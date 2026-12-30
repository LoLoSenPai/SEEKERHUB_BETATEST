import { Prisma } from "@prisma/client";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { prisma } from "@/src/lib/db";
import { dapportBridgeEnabled, isStoreImportEnabled } from "./enabled";
import { freshForMs } from "./policy";
import { activityCounts } from "./inbox";
import type { StorePresentation } from "./live-types";
import type { StoreVisibility } from "./visibility";

// Same association, account and signer checks as storeContext. Navigation only:
// GET /live still checks freshness and participation before exposing a thread.
export const eligible = Prisma.sql`
  FROM "StoreLink" l
  JOIN "StoreVersion" v ON v."projectId" = l."projectId" AND v."versionCode" = l."versionCode"
  JOIN "AppProject" p ON p.id = l."projectId" AND p."ownerId" = l."ownerId"
  JOIN "User" u ON u.id = l."ownerId"
  JOIN "BuilderProfile" b ON b."userId" = u.id
  LEFT JOIN "BetaPackage" pin ON pin."packageName" = l."packageName"
  WHERE l.status = 'ACTIVE' AND l."approvedAt" IS NOT NULL AND (l."verifiedListing" OR l."approvedBy" IS NOT NULL)
    AND p."deletedAt" IS NULL AND p."betaSuspendedAt" IS NULL
    AND b.status = 'ACTIVE' AND NOT u."isAnonymous" AND u."emailVerified"
    AND (p."androidPackageName" IS NULL OR p."androidPackageName" = l."packageName")
    AND (p."approvedSignerSha256" IS NULL OR p."approvedSignerSha256" = v."certificateSha256")
    AND (pin."signerSha256" IS NULL OR pin."signerSha256" = v."certificateSha256")
`;

const pageSize = 12;
const visibility = Prisma.sql`CASE WHEN l."isPublic" THEN 'PUBLIC' WHEN l."unlistedId" IS NOT NULL
  THEN 'UNLISTED' ELSE 'PRIVATE' END`;

// For discovery only. Just like Explore, the live page revalidates stale listings.
export async function publicFeedbackId(app: { appMint: string; packageName: string }) {
  if (!dapportBridgeEnabled() || !openBetasEnabled()) return null;
  const [page] = await prisma.$queryRaw<{ liveId: string }[]>`
    SELECT l."liveId" ${eligible}
    AND l."isPublic" AND l."appMint" = ${app.appMint} AND l."packageName" = ${app.packageName}`;
  return page?.liveId ?? null;
}

export async function listPublisherStoreApps(tx: Prisma.TransactionClient, ownerId: string, projectId: string | null) {
  type App = Pick<LiveLink, "projectId" | "name" | "isPublic" | "visibility" | "stale" | "unread" | "needsReply"> & { packageName: string };
  const rows = await tx.$queryRaw<App[]>`
    WITH apps AS (
      SELECT l."projectId", l."packageName", coalesce(l."listingName", l."packageName") AS name, l."isPublic",
        ${visibility} AS visibility,
        (l."checkedAt" <= ${new Date(Date.now() - freshForMs)} OR l."checkedAt" > ${new Date(Date.now() + 30_000)}) AS stale
      ${eligible} AND l."ownerId" = ${ownerId}
        ${projectId ? Prisma.sql`AND l."projectId" = ${projectId}` : Prisma.empty}
        AND NOT EXISTS (SELECT 1 FROM "TesterAccess" a WHERE a."projectId" = l."projectId"
          AND a."userId" = l."ownerId" AND a."revokedAt" IS NOT NULL)
      ORDER BY l."projectId" LIMIT 101
    )
    SELECT apps.*, CASE WHEN stale THEN 0 ELSE stats.unread END AS unread,
      CASE WHEN stale THEN 0 ELSE stats."needsReply" END AS "needsReply"
    FROM apps CROSS JOIN LATERAL (
      SELECT ${activityCounts(true)} FROM "StoreThread" t WHERE t."projectId" = apps."projectId" AND NOT apps.stale
    ) stats ORDER BY apps."projectId"`;
  return { apps: rows.slice(0, 100), truncated: rows.length > 100 };
}
type StoreCard = StorePresentation & {
  id: string; name: string; packageName: string; versionName: string; versionCode: number; stale: boolean;
};
type Search = Record<string, string | string[] | undefined>;

export async function getStoreCatalog(params: Search) {
  const q = typeof params.q === "string" ? Array.from(params.q.replaceAll("\0", "").trim()).slice(0, 80).join("") : "";
  if (!openBetasEnabled() || !isStoreImportEnabled()) return { cards: [], q, count: 0, page: 1, pages: 1 };
  const requested = typeof params.page === "string" && /^[1-9]\d{0,7}$/.test(params.page) ? Number(params.page) : 1;
  const filter = Prisma.sql`${eligible} AND l."isPublic"
    ${q ? Prisma.sql`AND (strpos(lower(l."listingName"), lower(${q})) > 0
      OR strpos(lower(l."packageName"), lower(${q})) > 0)` : Prisma.empty}`;
  return prisma.$transaction(async tx => {
    const [{ count }] = await tx.$queryRaw<{ count: number }[]>`SELECT COUNT(*)::int AS count ${filter}`;
    const pages = Math.max(1, Math.ceil(count / pageSize));
    const page = Math.min(requested, pages);
    const cards = !count ? [] : await tx.$queryRaw<StoreCard[]>`
      SELECT l."liveId" AS id, coalesce(l."listingName", l."packageName") AS name, l."packageName",
        l."listingIcon", l."listingBanner", left(l."listingDescription", 240) AS "listingDescription",
        v."versionCode", v."versionName",
        (l."checkedAt" <= ${new Date(Date.now() - freshForMs)} OR l."checkedAt" > ${new Date(Date.now() + 30_000)}) AS stale
      ${filter}
      ORDER BY lower(coalesce(l."listingName", l."packageName")), l."liveId"
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
    return { cards, q, count, pages, page };
  }, { isolationLevel: "RepeatableRead" });
}

export type LiveLink = {
  visibility: StoreVisibility;
  projectId: string; liveId: string; name: string; isPublic: boolean; stale: boolean;
  icon: string | null; version: string;
  total: number; incoming: number; retests: number; fixed: number;
  unread: number; needsReply: number;
};

export async function getLiveLinks({ sessionId, publisher = false, slug, pendingRefresh = false }: {
  sessionId: string | undefined; publisher?: boolean; slug?: string; pendingRefresh?: boolean;
}): Promise<LiveLink[]> {
  if (!sessionId || !isStoreImportEnabled()) return [];
  // Keep the session and aggregate in a single database snapshot. Never include a
  // report title, participant identity or any message in this navigation query.
  const scoped = publisher ? Prisma.sql`l."ownerId" = s."userId"` : Prisma.sql`
    l."ownerId" <> s."userId" AND (stats.total > 0 OR (l.visibility = 'PRIVATE' AND EXISTS (
      SELECT 1 FROM "StoreInvite" i WHERE i."projectId" = l."projectId" AND i."claimedBy" = s."userId"
    )))`;
  return prisma.$queryRaw<LiveLink[]>`
    WITH links AS (
      SELECT l."projectId", l."ownerId", l."liveId", coalesce(l."listingName", l."packageName") AS name, l."isPublic",
        l."listingIcon" AS icon, v."versionName" AS version,
        ${visibility} AS visibility,
        (l."checkedAt" <= ${new Date(Date.now() - freshForMs)} OR l."checkedAt" > ${new Date(Date.now() + 30_000)}) AS stale
      ${eligible} ${slug ? Prisma.sql`AND p.slug = ${slug}` : Prisma.empty}
    )
    SELECT l."projectId", l."liveId", l.name, l."isPublic", l.visibility, l.stale, l.icon, l.version,
      CASE WHEN l.stale THEN 0 ELSE stats.total END AS total,
      CASE WHEN l.stale THEN 0 ELSE stats.incoming END AS incoming,
      CASE WHEN l.stale THEN 0 ELSE stats.unread END AS unread,
      CASE WHEN l.stale THEN 0 ELSE stats."needsReply" END AS "needsReply",
      CASE WHEN l.stale THEN 0 ELSE stats.retests END AS retests,
      CASE WHEN l.stale THEN 0 ELSE stats.fixed END AS fixed
    FROM links l
    JOIN "Session" s ON s.id = ${sessionId} AND s."expiresAt" > ${new Date()} AND s."impersonatedBy" IS NULL
    CROSS JOIN LATERAL (
      SELECT COUNT(*)::int AS total,
        ${activityCounts(publisher)},
        COUNT(*) FILTER (WHERE t.status = 'NEW')::int AS incoming,
        COUNT(*) FILTER (WHERE t.status = 'READY_TO_RETEST')::int AS retests,
        COUNT(*) FILTER (WHERE t.status = 'FIXED')::int AS fixed
      FROM "StoreThread" t WHERE t."projectId" = l."projectId" ${publisher ? Prisma.empty : Prisma.sql`AND t."userId" = s."userId"`}
    ) stats
    WHERE ${scoped} AND NOT EXISTS (
      SELECT 1 FROM "TesterAccess" a WHERE a."projectId" = l."projectId" AND a."userId" = s."userId" AND a."revokedAt" IS NOT NULL
    )
    ${pendingRefresh ? Prisma.sql`
      AND l.stale AND (stats.unread > 0 OR stats."needsReply" > 0)
      ORDER BY stats.unread DESC, stats."needsReply" DESC, l."liveId" LIMIT 3`
    : Prisma.sql`ORDER BY unread DESC, "needsReply" DESC, ${publisher ? Prisma.sql`incoming` : Prisma.sql`retests`} DESC, lower(l.name), l."liveId"`}`;
}
