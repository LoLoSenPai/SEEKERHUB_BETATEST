import type { Prisma } from "@prisma/client";
import { prisma } from "@/src/lib/db";
import { activeBetaRelease, betaSnapshotSelect } from "./policy";
import { snapshotMedia } from "./queries";
import { orphanHold } from "./moderation";

const queues = {
  pending: { mode: "PUBLIC", review: "PENDING", release: activeBetaRelease },
  live: { review: "APPROVED", release: activeBetaRelease },
  rejected: { review: "REJECTED", withdrawnAt: null },
  suspended: { review: "SUSPENDED" },
} satisfies Record<string, Prisma.BetaListingWhereInput>;

export const reviewViews = {
  pending: "Pending", live: "Live", reports: "Unresolved reports", rejected: "Rejected", suspended: "Suspended",
};
type View = keyof typeof reviewViews;
const pageSize = 8;

export function countPendingBetas() {
  return prisma.betaListing.count({ where: queues.pending });
}

const select = {
  ...betaSnapshotSelect, category: true, featured: true, reviewNote: true, updatedAt: true, reapprovalRequired: true,
  _count: { select: { reports: { where: { resolvedAt: null } } } },
  release: { select: {
    projectId: true, status: true, deletedAt: true, versionName: true, versionCode: true, minSdk: true,
    project: { select: {
      androidPackageName: true, approvedSignerSha256: true, betaSuspendedAt: true, deletedAt: true,
      owner: { select: { email: true, emailVerified: true } },
    } },
    buildAsset: { select: { signerSha256: true, androidDebugCertificate: true, sha256Checksum: true, validatedAt: true, fileSizeBytes: true } },
    accessPolicy: { select: {
      requireLinkedWallet: true, requireVerifiedSeeker: true, requireSolanaMobile: true,
      requireInviteAcceptance: true, testerGroupId: true, _count: { select: { walletEntries: true } },
    } },
    _count: { select: { enrollments: true } },
  } },
} satisfies Prisma.BetaListingSelect;

export async function getReviewPage(params: Record<string, string | string[] | undefined>) {
  const view = typeof params.view === "string" && Object.hasOwn(reviewViews, params.view)
    ? params.view as View : "pending";
  const page = typeof params.page === "string" && /^[1-9]\d{0,5}$/.test(params.page) ? Number(params.page) : 1;
  const pagination = { skip: (page - 1) * pageSize, take: pageSize + 1 };

  // Page reports themselves: one listing can have many, even after archival or soft deletion.
  const rows = view === "reports"
    ? (await prisma.betaReport.findMany({
        ...pagination, where: { resolvedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, reason: true, details: true, createdAt: true, listing: { select } },
      })).map(({ listing, ...report }) => ({ listing, report }))
    : (await prisma.betaListing.findMany({
        ...pagination, where: queues[view], select,
        orderBy: [{ updatedAt: view === "pending" ? "asc" : "desc" }, { id: "asc" }],
      })).map(listing => ({ listing, report: null }));

  const visible = rows.slice(0, pageSize);
  const listings = new Map(visible.map(({ listing }) => [listing.id, listing]));
  // Reports bypass the active release filter, but their public links and actions must not.
  const [images, activeReports, holds] = await Promise.all([
    snapshotMedia([...listings.values()], true),
    view === "reports" && listings.size ? prisma.betaListing.findMany({
      where: { id: { in: [...listings.keys()] }, release: activeBetaRelease }, select: { id: true },
    }) : [],
    view === "suspended" ? prisma.appProject.findMany({
      where: orphanHold, ...pagination, orderBy: [{ betaSuspendedAt: "desc" }, { id: "asc" }],
      select: { id: true, name: true, androidPackageName: true, betaSuspendedAt: true },
    }) : [],
  ]);
  return {
    view, page, holds: holds.slice(0, pageSize), hasNext: rows.length > pageSize || holds.length > pageSize,
    items: visible.map(row => ({
      ...row, media: images.get(row.listing.id) ?? [],
      active: view === "live" || view === "pending" || activeReports.some(item => item.id === row.listing.id),
    })),
  };
}

export type ReviewItem = Awaited<ReturnType<typeof getReviewPage>>["items"][number];
