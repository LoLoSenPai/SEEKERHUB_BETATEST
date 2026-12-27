import "server-only";
import type { BetaListing } from "@prisma/client";
import { prisma } from "@/src/lib/db";
import { createSignedMediaUrl } from "@/src/lib/storage/project-media";
import type { ProjectMediaItem } from "./types";

type Snapshot = Pick<BetaListing, "mediaIds" | "review" | "mode" | "withdrawnAt">;

function isApprovedPublic(snapshot?: Snapshot | null) {
  return snapshot?.mode === "PUBLIC" && snapshot.review === "APPROVED" && snapshot.withdrawnAt === null;
}

// Pass only the most recent, metadata-authorized build per project. Public and
// unlisted builds must never inherit an icon edited after the listing snapshot.
export async function getLibraryIcons(builds: { projectId: string; betaListing?: Snapshot | null }[]) {
  const result = new Map<string, ProjectMediaItem[]>();
  const snapshots = new Map(builds.map(build => [build.projectId, build.betaListing]));
  if (!snapshots.size) return result;
  const retained = builds.flatMap(({ projectId, betaListing }) => betaListing && isApprovedPublic(betaListing)
    ? [{ projectId, id: { in: betaListing.mediaIds } }] : []);
  const icons = await prisma.projectMedia.findMany({
    where: { projectId: { in: [...snapshots.keys()] }, kind: "ICON", deletedAt: null, project: { deletedAt: null },
      ...(retained.length ? { OR: [{ status: "READY" }, { status: "RETAINED", OR: retained }] } : { status: "READY" }) },
    select: { id: true, kind: true, storageKey: true, width: true, height: true, position: true, projectId: true },
  });
  await Promise.all(icons.map(async ({ storageKey, projectId, ...icon }) => {
    const snapshot = snapshots.get(projectId);
    if (!snapshots.has(projectId) || (snapshot && !snapshot.mediaIds.includes(icon.id))) return;
    result.set(projectId, [{ ...icon, url: await createSignedMediaUrl(storageKey) }]);
  }));
  return result;
}

/**
 * AUTHORIZATION PRECONDITION: the caller must already have checked project ownership,
 * canViewMetadata, or a valid invite. Never expose this helper through a public endpoint.
 * Do not persist/cache the result: private bearer URLs expire after 60 seconds.
 */
export async function getProjectMedia(projectId: string, listing?: Snapshot | null): Promise<ProjectMediaItem[]> {
  const snapshotIds = listing?.mediaIds;
  if (snapshotIds?.length === 0) return [];
  const rows = await prisma.projectMedia.findMany({
    where: { projectId, status: isApprovedPublic(listing) ? { in: ["READY", "RETAINED"] } : "READY",
      deletedAt: null, project: { deletedAt: null }, ...(snapshotIds ? { id: { in: snapshotIds } } : {}) },
    orderBy: [{ kind: "asc" }, { position: "asc" }],
    select: { id: true, kind: true, storageKey: true, width: true, height: true, position: true },
    take: 7,
  });
  return Promise.all(rows.map(async ({ storageKey, ...item }) => ({
    ...item, position: snapshotIds ? snapshotIds.indexOf(item.id) : item.position, url: await createSignedMediaUrl(storageKey),
  })));
}
