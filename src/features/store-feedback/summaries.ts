import { prisma } from "@/src/lib/db";
import { isStoreImportEnabled } from "./enabled";
import type { StorePresentation } from "./live-types";
import { freshForMs } from "./policy";

export async function storeSummaries(ownerId: string, projectId?: string) {
  if (!isStoreImportEnabled()) return new Map<string, StoreSummary>();
  const links = await prisma.storeLink.findMany({
    where: { ownerId, projectId, project: { ownerId, deletedAt: null } },
    select: {
      projectId: true, packageName: true, status: true, revision: true, versionCode: true, reason: true,
      liveId: true, isPublic: true, checkedAt: true, listingName: true,
      ...(projectId && {
        listingIcon: true, listingDescription: true, listingBanner: true, listingScreenshots: true,
        unlistedId: true, invites: {
          select: { id: true, label: true, expiresAt: true, claimedAt: true },
          where: { OR: [{ claimedAt: { not: null } }, { expiresAt: { gt: new Date() } }] },
          orderBy: { createdAt: "desc" as const },
        },
      }),
      versions: { orderBy: { versionCode: "desc" }, take: 1, select: { versionName: true, versionCode: true } },
    },
  });
  const now = Date.now();
  return new Map<string, StoreSummary>(links.map(({ versions, checkedAt, invites, ...link }) => [link.projectId, {
    invites: invites?.map(({ expiresAt, claimedAt, ...invite }) => ({
      ...invite, expiresAt: expiresAt.toISOString(), claimedAt: claimedAt?.toISOString() ?? null,
    })),
    stale: now - checkedAt.getTime() >= freshForMs || checkedAt.getTime() > now + 30_000,
    ...link, version: versions[0]?.versionCode === link.versionCode ? versions[0].versionName : "#" + link.versionCode,
  }]));
}

export type StoreSummary = StorePresentation & {
  stale: boolean; listingName: string | null;
  liveId: string; isPublic: boolean;
  unlistedId?: string | null;
  invites?: { id: string; label: string; expiresAt: string; claimedAt: string | null }[];
  projectId: string; packageName: string; revision: string; version: string;
  status: "ACTIVE" | "PENDING" | "REVOKED" | "SUSPENDED"; reason: string | null;
};

export function storeLabel(link: StoreSummary) {
  if (link.reason === "DECLINED") return "Declined";
  return { ACTIVE: "Connected", PENDING: "In review", REVOKED: "Disconnected", SUSPENDED: "Suspended" }[link.status];
}
