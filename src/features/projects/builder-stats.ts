import { prisma } from "@/src/lib/db";
import { releaseAnalyticsClaimScope } from "@/src/lib/analytics";

type BuilderStatsRow = {
  claims: bigint;
  pendingClaims: bigint;
  revokedClaims: bigint;
  grantedPlaces: bigint;
  occupiedPlaces: bigint;
  uniqueTesters: bigint;
  uniqueViews: bigint;
  viewerAccounts: bigint;
  viewerGuests: bigint;
  downloaderAccounts: bigint;
  downloaderGuests: bigint;
  downloads: bigint;
  feedback: bigint;
  retainedProjectCount: bigint;
  retainedReleaseCount: bigint;
};

function count(value: bigint) {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new RangeError("Dashboard count exceeds safe integer range");
  return result;
}

function identities(accounts: bigint, guests: bigint) {
  return { accounts: count(accounts), guests: count(guests), total: count(accounts + guests) };
}

// BetaEnrollment is unique per (releaseId, userId). Only private builds with
// both grants and personal retests need another query to resolve the overlap.
export async function getReleaseTesterCount(release: {
  id: string; projectId: string; publishedAt: Date; betaListing: { id: string } | null;
  _count: { enrollments: number }; analytics: { uniqueTesters: number };
}) {
  if (release.betaListing || !release.analytics.uniqueTesters) return release._count.enrollments;
  if (!release._count.enrollments) return release.analytics.uniqueTesters;
  return prisma.user.count({
    where: { OR: [
      { betaEnrollments: { some: { releaseId: release.id } } },
      { inviteClaims: { some: {
        ...releaseAnalyticsClaimScope(release), grantedAt: { not: null }, revokedAt: null,
      } } },
    ] },
  });
}

export async function getBuilderStats(ownerId: string) {
  // Historical totals include soft-deleted projects/releases and closed invite links.
  const [row] = await prisma.$queryRaw<BuilderStatsRow[]>`
    WITH projects AS (
      SELECT id FROM "AppProject" WHERE "ownerId" = ${ownerId}
    ), releases AS (
      SELECT r.id FROM "Release" r JOIN projects p ON p.id = r."projectId"
    ), link_claims AS (
      SELECT c."userId", c."grantedAt", c."revokedAt"
      FROM projects p
      JOIN "InviteLink" i ON i."projectId" = p.id
      JOIN "InviteClaim" c ON c."inviteLinkId" = i.id
    ), testers AS (
      SELECT "userId" FROM link_claims WHERE "grantedAt" IS NOT NULL AND "revokedAt" IS NULL
      UNION
      SELECT e."userId" FROM releases r JOIN "BetaEnrollment" e ON e."releaseId" = r.id
    ), claim_stats AS (
      SELECT count(*) AS claims,
             count(*) FILTER (WHERE c."grantedAt" IS NULL AND c."revokedAt" IS NULL) AS "pendingClaims",
             count(*) FILTER (WHERE c."revokedAt" IS NOT NULL) AS "revokedClaims",
             count(c."grantedAt") FILTER (WHERE c."revokedAt" IS NULL) AS "grantedPlaces",
             count(c."grantedAt") AS "occupiedPlaces"
      FROM link_claims c
    ), views_by_user AS (
      SELECT v."userId", count(DISTINCT v."releaseId") AS views
      FROM releases r JOIN "ReleaseViewEvent" v ON v."releaseId" = r.id
      WHERE v."userId" IS NOT NULL
      GROUP BY v."userId"
    ), view_stats AS (
      SELECT coalesce(sum(v.views), 0)::bigint AS "uniqueViews",
             count(*) FILTER (WHERE NOT u."isAnonymous") AS "viewerAccounts",
             count(*) FILTER (WHERE u."isAnonymous") AS "viewerGuests"
      FROM views_by_user v LEFT JOIN "User" u ON u.id = v."userId" AND u.id <> ''
    ), downloads_by_user AS (
      SELECT d."userId", count(*) AS downloads
      FROM releases r JOIN "DownloadEvent" d ON d."releaseId" = r.id
      GROUP BY d."userId"
    ), download_stats AS (
      SELECT coalesce(sum(d.downloads), 0)::bigint AS downloads,
             count(*) FILTER (WHERE NOT u."isAnonymous") AS "downloaderAccounts",
             count(*) FILTER (WHERE u."isAnonymous") AS "downloaderGuests"
      FROM downloads_by_user d LEFT JOIN "User" u ON u.id = d."userId" AND u.id <> ''
    )
    SELECT c.*, v.*, d.*,
           (SELECT count(*) FROM testers) AS "uniqueTesters",
           (SELECT count(*) FROM releases r JOIN "FeedbackReport" f ON f."releaseId" = r.id) AS feedback,
           (SELECT count(*) FROM projects) AS "retainedProjectCount",
           (SELECT count(*) FROM releases) AS "retainedReleaseCount"
    FROM claim_stats c CROSS JOIN view_stats v CROSS JOIN download_stats d
  `;

  const downloaders = identities(row.downloaderAccounts, row.downloaderGuests);
  return {
    claims: count(row.claims),
    pendingClaims: count(row.pendingClaims),
    revokedClaims: count(row.revokedClaims),
    grantedPlaces: count(row.grantedPlaces),
    occupiedPlaces: count(row.occupiedPlaces),
    uniqueTesters: count(row.uniqueTesters),
    uniqueViews: count(row.uniqueViews),
    viewers: identities(row.viewerAccounts, row.viewerGuests),
    uniqueDownloaders: downloaders.total,
    downloaders,
    downloads: count(row.downloads),
    feedback: count(row.feedback),
    retainedProjectCount: count(row.retainedProjectCount),
    retainedReleaseCount: count(row.retainedReleaseCount),
  };
}
