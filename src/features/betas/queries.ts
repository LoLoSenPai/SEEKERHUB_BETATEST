import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/src/lib/db";
import { createSignedMediaUrl } from "@/src/lib/storage/project-media";
import { formatBytes } from "@/src/lib/utils";
import type { ProjectMediaItem } from "@/src/features/project-media/types";
import { type BetaCard, type ExploreFilters, pageSize } from "./catalog";
import { activeBetaRelease, availability, betaAccessSelect, openBetasEnabled } from "./policy";
import { eligibleForBeta, getBetaParticipant } from "./enrollment";
import { getAccessibleReleasesForUser } from "@/src/features/projects/queries";

const selection = {
  ...betaAccessSelect, category: true, publisherName: true, name: true, description: true,
  testingFocus: true, mediaIds: true, featured: true,
  release: { select: {
    id: true, projectId: true, versionName: true, minSdk: true,
    project: { select: { androidPackageName: true } },
    buildAsset: { select: { fileSizeBytes: true } },
    accessPolicy: { include: { walletEntries: true } },
    _count: { select: { enrollments: true } },
  } },
} satisfies Prisma.BetaListingSelect;

type Listing = Prisma.BetaListingGetPayload<{ select: typeof selection }>;
type CatalogRow = Omit<Listing, "release" | "closedAt" | "withdrawnAt"> & {
  total: number; releaseId: string; projectId: string; versionName: string; fileSizeBytes: bigint;
  enrollments: number; requireVerifiedSeeker: boolean; requireLinkedWallet: boolean;
};

type CardListing = Omit<Listing, "release" | "closedAt" | "withdrawnAt"> & {
  release: Pick<Listing["release"], "id" | "projectId" | "versionName" | "buildAsset" | "_count"> & {
    accessPolicy: Pick<CatalogRow, "requireVerifiedSeeker" | "requireLinkedWallet"> | null;
  };
};

// Replacements never inherit review approval. Retained originals belong only to approved public snapshots.
export async function snapshotMedia(listings: (Pick<Listing, "id" | "mediaIds" | "mode" | "review"> & { release: { projectId: string } })[], includeScreenshots: boolean, surface: "review" | "catalog" = "review") {
  const ids = listings.flatMap(item => item.mediaIds);
  const items = ids.length ? await prisma.projectMedia.findMany({
    where: {
      id: { in: ids }, status: { in: ["READY", "RETAINED"] }, deletedAt: null, project: { deletedAt: null },
      ...(!includeScreenshots ? { kind: { in: ["ICON", "BANNER"] } } : {}),
    },
    select: { id: true, status: true, kind: true, projectId: true, storageKey: true, width: true, height: true },
  }) : [];
  const media = new Map(items.map(item => [item.id, item]));
  const result = new Map<string, ProjectMediaItem[]>();
  await Promise.all(listings.map(async listing => {
    const matches = listing.mediaIds.flatMap(id => {
      const row = media.get(id);
      if (row?.status === "RETAINED" && (listing.mode !== "PUBLIC" || listing.review !== "APPROVED")) return [];
      return row && row.projectId === listing.release.projectId ? [row] : [];
    });
    const cacheable = surface === "catalog" && listing.mode === "PUBLIC" && listing.review === "APPROVED";
    result.set(listing.id, await Promise.all(matches.map(async ({ id, kind, width, height, storageKey }, position) =>
      ({ id, kind, width, height, position, url: await createSignedMediaUrl(storageKey, cacheable ? "approved-public" : "private") }))));
  }));
  return result;
}

function card(listing: CardListing, media: Map<string, ProjectMediaItem[]>, joined: boolean): BetaCard {
  const { id, mode, category, name, publisherName, description, testingFocus, featured, release, closesAt, maxSeats } = listing;
  const audience = release.accessPolicy?.requireVerifiedSeeker ? "SGT" : release.accessPolicy?.requireLinkedWallet ? "WALLET" : "ANDROID";
  return {
    id, mode, category, name, publisherName, description, testingFocus, featured, audience,
    version: release.versionName, size: formatBytes(release.buildAsset!.fileSizeBytes),
    remaining: maxSeats === null ? null : Math.max(0, maxSeats - release._count.enrollments),
    closesAt: closesAt?.toISOString() ?? null, media: media.get(id) ?? [], joined,
  };
}

// Choose the latest active listing before applying capacity or search filters.
// Materialize just the requested cards in the same statement as their access
// checks. A full or closed build must not cause an older build to resurface.
async function explorePage(filters: ExploreFilters, now: Date, userId?: string) {
  const { q, category, access, page } = filters;
  const search = q ? Prisma.sql`AND (
    strpos(lower(b."name"), lower(${q})) > 0 OR strpos(lower(b."publisherName"), lower(${q})) > 0
    OR strpos(lower(b."description"), lower(${q})) > 0 OR strpos(lower(b."testingFocus"), lower(${q})) > 0
  )` : Prisma.empty;
  const audienceFilter = access === "SGT" ? Prisma.sql`AND a."requireVerifiedSeeker"`
    : access === "WALLET" ? Prisma.sql`AND NOT a."requireVerifiedSeeker" AND a."requireLinkedWallet"`
    : access === "ANDROID" ? Prisma.sql`AND NOT a."requireVerifiedSeeker" AND NOT a."requireLinkedWallet"`
    : Prisma.empty;
  const matches = await prisma.$queryRaw<CatalogRow[]>`
    WITH latest AS (
      SELECT DISTINCT ON (r."projectId") b.id
      FROM "BetaListing" b
      JOIN "Release" r ON r.id = b."releaseId"
      JOIN "AppProject" p ON p.id = r."projectId"
      JOIN "BuilderProfile" owner ON owner."userId" = p."ownerId"
      JOIN "BuildAsset" apk ON apk."releaseId" = r.id
      JOIN "AccessPolicy" a ON a."releaseId" = r.id
      WHERE b.mode = 'PUBLIC' AND b.review = 'APPROVED' AND b."withdrawnAt" IS NULL
        AND r.status = 'PUBLISHED' AND r."deletedAt" IS NULL AND apk."validatedAt" IS NOT NULL
        AND p."deletedAt" IS NULL AND p."betaSuspendedAt" IS NULL AND owner.status = 'ACTIVE'
        AND (b."privateGrantsUntil" IS NOT NULL OR (NOT a."requireInviteAcceptance" AND NOT a."allowPreviousReleases"))
        AND a."testerGroupId" IS NULL
        AND NOT EXISTS (SELECT 1 FROM "AccessPolicyWalletEntry" w WHERE w."accessPolicyId" = a.id)
        ${userId ? Prisma.sql`AND NOT EXISTS (
          SELECT 1 FROM "TesterAccess" t WHERE t."projectId" = p.id AND t."userId" = ${userId} AND t."revokedAt" IS NOT NULL
        )` : Prisma.empty}
      ORDER BY r."projectId", b."createdAt" DESC, b.id DESC
    ), ranked AS (
      SELECT b.id, count(*) OVER ()::integer AS total,
        row_number() OVER (ORDER BY b.featured DESC, b."createdAt" DESC, b.id DESC) AS position
      FROM latest JOIN "BetaListing" b ON b.id = latest.id
      JOIN "AccessPolicy" a ON a."releaseId" = b."releaseId"
      WHERE b."closedAt" IS NULL AND (b."closesAt" IS NULL OR b."closesAt" > ${now})
        AND (b."maxSeats" IS NULL OR b."maxSeats" > (
          SELECT count(*) FROM "BetaEnrollment" e WHERE e."releaseId" = b."releaseId"
        ))
        ${category ? Prisma.sql`AND b.category = ${category}::"BetaCategory"` : Prisma.empty}
        ${audienceFilter} ${search}
    )
    SELECT b.id, ranked.total, b.mode, b.review, b.category, b."publisherName", b.name, b.description,
      b."testingFocus", b."mediaIds", b.featured, b."closesAt", b."maxSeats", b."privateGrantsUntil",
      b."releaseId", r."projectId", r."versionName", apk."fileSizeBytes", a."requireVerifiedSeeker", a."requireLinkedWallet",
      CASE WHEN b."maxSeats" IS NULL THEN 0 ELSE (
        SELECT count(*)::integer FROM "BetaEnrollment" e WHERE e."releaseId" = b."releaseId"
      ) END AS enrollments
    FROM ranked JOIN "BetaListing" b ON b.id = ranked.id
    JOIN "Release" r ON r.id = b."releaseId"
    JOIN "BuildAsset" apk ON apk."releaseId" = r.id
    JOIN "AccessPolicy" a ON a."releaseId" = r.id
    WHERE (position - 1) / ${pageSize} = least(${page - 1}, (total - 1) / ${pageSize})
    ORDER BY position
  `;
  const count = matches[0]?.total ?? 0;
  const pages = Math.max(1, Math.ceil(count / pageSize));
  const visible: CardListing[] = matches.map(row => ({
    ...row,
    release: {
      id: row.releaseId, projectId: row.projectId, versionName: row.versionName,
      buildAsset: { fileSizeBytes: row.fileSizeBytes }, _count: { enrollments: row.enrollments },
      accessPolicy: { requireVerifiedSeeker: row.requireVerifiedSeeker, requireLinkedWallet: row.requireLinkedWallet },
    },
  }));
  return { visible, count, pages, page: Math.min(page, pages) };
}

async function joinedReleases(visible: CardListing[], userId?: string) {
  if (!userId || !visible.length) return new Set<string>();
  const ids = visible.map(row => row.release.id);
  // Converted listings can also have earlier private grants. Resolve that page
  // in one library lookup, not one access query per card.
  if (visible.some(row => row.privateGrantsUntil)) {
    const builds = await getAccessibleReleasesForUser(userId, undefined, ids);
    return new Set(builds.map(build => build.id));
  }
  const enrolled = await prisma.betaEnrollment.findMany({
    where: { userId, source: "OPEN", releaseId: { in: ids } }, select: { releaseId: true },
  });
  return new Set(enrolled.map(item => item.releaseId));
}

export function getExploreWallet(userId: string) {
  return prisma.wallet.findMany({
    where: { userId }, orderBy: [{ isPrimary: "desc" }, { verifiedAt: "desc" }],
    select: { address: true, isPrimary: true }, take: 1,
  });
}

export async function getExplore(filters: ExploreFilters, userId?: string) {
  if (!openBetasEnabled()) return null;
  const { visible, count, pages, page } = await explorePage(filters, new Date(), userId);
  const [images, joined] = await Promise.all([snapshotMedia(visible, false, "catalog"), joinedReleases(visible, userId)]);
  return { cards: visible.map(row => card(row, images, joined.has(row.release.id))), count, pages, page };
}

export async function getBetaDetail(id: string, userId?: string) {
  if (!openBetasEnabled() || !z.uuid().safeParse(id).success) return null;
  const listing = await prisma.betaListing.findFirst({ where: { id, review: "APPROVED", release: activeBetaRelease }, select: selection });
  if (!listing?.release.accessPolicy) return null;
  const { release } = listing;
  const [tester, images] = await Promise.all([
    userId ? getBetaParticipant(prisma, userId, release.projectId, release.id, listing.privateGrantsUntil) : null,
    snapshotMedia([listing], true, "catalog"),
  ]);
  const revoked = Boolean(tester?.testerAccesses.some(access => access.revokedAt));
  const joined = Boolean(tester?.joined) && !revoked;
  const now = new Date();
  const seats = availability(listing, release._count.enrollments, now);
  const access = eligibleForBeta(listing.release.accessPolicy, tester?.wallets ?? [], release.projectId, revoked, now);
  return {
    ...card(listing, images, joined), releaseId: release.id, packageName: release.project.androidPackageName, minSdk: release.minSdk,
    seats, revoked, requirementMet: access.canDownload,
    linkedWallets: tester?.wallets.map(({ id, address, isPrimary, seekerGenesisVerificationExpiresAt }) =>
      ({ id, address, isPrimary, seekerGenesisVerificationExpiresAt })) ?? [],
  };
}

export async function canRenewListingMedia(mediaId: string, projectId: string, refererPath: string) {
  if (!openBetasEnabled()) return false;
  const id = /^\/beta\/([^/]+)$/.exec(refererPath)?.[1];
  const explore = refererPath === "/explore";
  if (!explore && !z.uuid().safeParse(id).success) return false;
  const now = new Date();
  const listing = await prisma.betaListing.findFirst({
    where: { ...(explore ? { mode: "PUBLIC", closedAt: null, OR: [{ closesAt: null }, { closesAt: { gt: now } }] } : { id }),
      review: "APPROVED", mediaIds: { has: mediaId }, release: { ...activeBetaRelease, projectId } },
    select: { id: true },
  });
  return Boolean(listing);
}
