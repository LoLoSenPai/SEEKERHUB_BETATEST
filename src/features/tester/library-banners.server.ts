import type { BetaListing, Prisma } from "@prisma/client";
import type { ProjectMediaItem } from "@/src/features/project-media/types";
import { prisma } from "@/src/lib/db";
import { createSignedMediaUrl } from "@/src/lib/storage/project-media";

type LibraryBuild = {
  projectId: string;
  decision: { canViewMetadata: boolean };
  betaListing: Pick<BetaListing, "mediaIds" | "withdrawnAt" | "mode" | "review"> | null;
};

// Scope each banner to the same build as the card's name and icon. A missing
// snapshot is not permission to fall back to the project's current artwork.
export async function getLibraryBanners(builds: LibraryBuild[]) {
  const banners = new Map<string, ProjectMediaItem>();
  const scopes: Prisma.ProjectMediaWhereInput[] = [];
  for (const { projectId, decision, betaListing } of builds) {
    if (!decision.canViewMetadata) continue;
    if (betaListing === null) {
      scopes.push({ projectId, status: "READY" });
    } else if (betaListing?.review === "APPROVED" && betaListing.withdrawnAt === null && betaListing.mediaIds.length) {
      scopes.push({
        projectId, id: { in: betaListing.mediaIds },
        status: betaListing.mode === "PUBLIC" ? { in: ["READY", "RETAINED"] } : "READY",
      });
    }
  }
  if (!scopes.length) return banners;
  const rows = await prisma.projectMedia.findMany({
    where: { kind: "BANNER", deletedAt: null, project: { deletedAt: null }, OR: scopes },
    select: { projectId: true, id: true, storageKey: true, width: true, height: true, position: true },
  });
  await Promise.all(rows.map(async ({ projectId, storageKey, ...banner }) => {
    banners.set(projectId, { ...banner, kind: "BANNER", url: await createSignedMediaUrl(storageKey) });
  }));
  return banners;
}
