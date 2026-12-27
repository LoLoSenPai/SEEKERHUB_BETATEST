import { prisma } from "@/src/lib/db";
import { activeBetaRelease, availability, openBetasEnabled } from "./policy";

type LibraryEntry = { projectId: string; publishedAt: Date; betaListing?: { mode: string } | null };

// Show a link, never enroll a tester or expose the next unlisted release.
export async function publicUpdates(library: LibraryEntry[], userId: string) {
  const updates = new Map<string, { id: string; version: string }>();
  if (!openBetasEnabled()) return updates;
  const followed = new Map(library.filter(build => build.betaListing?.mode === "PUBLIC")
    .map(build => [build.projectId, build.publishedAt]));
  if (!followed.size) return updates;
  const listings = await prisma.betaListing.findMany({
    where: {
      mode: "PUBLIC", review: "APPROVED",
      release: {
        ...activeBetaRelease, projectId: { in: [...followed.keys()] },
        project: { ...activeBetaRelease.project, testerAccesses: { none: { userId, revokedAt: { not: null } } } },
      },
    },
    select: {
      id: true, closedAt: true, closesAt: true, maxSeats: true, release: { select: {
        projectId: true, versionName: true, publishedAt: true, _count: { select: { enrollments: true } },
      } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const now = new Date();
  for (const item of listings) {
    const { projectId, publishedAt, versionName, _count } = item.release;
    const previous = followed.get(projectId);
    followed.delete(projectId);
    if (previous && publishedAt > previous && availability(item, _count.enrollments, now) === "open") {
      updates.set(projectId, { id: item.id, version: versionName });
    }
  }
  return updates;
}
