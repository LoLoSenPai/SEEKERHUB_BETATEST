import type { AccessPolicy, BetaListing, Prisma, Release } from "@prisma/client";

export function visibilityRevision(release: Pick<Release, "updatedAt"> & {
  accessPolicy: Pick<AccessPolicy, "updatedAt"> | null;
  betaListing: Pick<BetaListing, "id" | "updatedAt" | "withdrawnAt"> | null;
}) {
  const listing = release.betaListing?.withdrawnAt ? null : release.betaListing;
  return [release.updatedAt.getTime(), release.accessPolicy?.updatedAt.getTime(),
    listing?.id, listing?.updatedAt.getTime()].join(":");
}

// Server-only switch. Existing private builds never depend on this flag.
export function openBetasEnabled() {
  return process.env.PUBLIC_BETAS_ENABLED === "true";
}

export const betaAccessSelect = {
  id: true, mode: true, review: true, maxSeats: true, closesAt: true, closedAt: true,
  withdrawnAt: true, privateGrantsUntil: true,
} as const;

export const privateRelease = {
  OR: [{ betaListing: null }, { betaListing: { withdrawnAt: { not: null } } }],
} satisfies Prisma.ReleaseWhereInput;

export function currentListing<T extends { betaListing: { withdrawnAt: Date | null } | null }>(release: T): T {
  return release.betaListing?.withdrawnAt ? { ...release, betaListing: null } : release;
}

export const betaSnapshotSelect = {
  ...betaAccessSelect, name: true, description: true, publisherName: true, mediaIds: true, testingFocus: true,
} as const;

export function withBetaProfile<T extends {
  project: { name: string; description: string | null; publisherName: string | null };
  betaListing?: Pick<BetaListing, "name" | "description" | "publisherName" | "review" | "withdrawnAt"> | null;
}>(release: T): T {
  if (!release.betaListing) return release;
  if (release.betaListing.withdrawnAt || release.betaListing.review !== "APPROVED") return { ...release, betaListing: null };
  const { name, description, publisherName } = release.betaListing;
  return { ...release, project: { ...release.project, name, description, publisherName } };
}

export type SeatLimit = Pick<BetaListing, "maxSeats" | "closedAt" | "closesAt">;

export function availability(listing: SeatLimit, taken: number, now = new Date()) {
  if (listing.closedAt || (listing.closesAt && listing.closesAt <= now)) return "closed";
  if (listing.maxSeats !== null && taken >= listing.maxSeats) return "full";
  return "open";
}

// Closing recruitment does not kick out existing testers. Moderation does.
export const activeBetaRelease = {
  status: "PUBLISHED", deletedAt: null,
  project: { deletedAt: null, betaSuspendedAt: null, owner: { builderProfile: { status: "ACTIVE" } } },
  buildAsset: { validatedAt: { not: null } },
  betaListing: { withdrawnAt: null },
  accessPolicy: { testerGroupId: null, walletEntries: { none: {} } },
  // Converted releases keep the original invitation policy for prior grants.
  OR: [
    { betaListing: { privateGrantsUntil: { not: null } } },
    { accessPolicy: { requireInviteAcceptance: false, allowPreviousReleases: false } },
  ],
} satisfies Prisma.ReleaseWhereInput;

export const pendingReviews = {
  mode: "PUBLIC", withdrawnAt: null, release: activeBetaRelease,
  OR: [{ review: "PENDING" }, { review: "APPROVED", revision: { status: "PENDING" } }],
} satisfies Prisma.BetaListingWhereInput;

export function testerReleaseScope(userId?: string): Prisma.ReleaseWhereInput {
  const listings: Prisma.ReleaseWhereInput[] = [
    { betaListing: { review: "APPROVED" } },
  ];
  if (userId) listings.push({
    betaListing: { review: { in: ["PENDING", "REJECTED"] }, reapprovalRequired: false },
    OR: [
      { betaListing: { privateGrantsUntil: { not: null } } },
      { enrollments: { some: { userId } } },
    ],
  });
  return {
    status: "PUBLISHED", deletedAt: null,
    project: { deletedAt: null, betaSuspendedAt: null },
    OR: [
      ...privateRelease.OR,
      ...(openBetasEnabled() ? [{ ...activeBetaRelease, AND: { OR: listings } }] : []),
    ],
  };
}

export function betaGate(release: {
  betaListing?: Pick<BetaListing, "review"> & Partial<Pick<BetaListing, "withdrawnAt" | "privateGrantsUntil">> & SeatLimit | null;
  enrollments?: { source: string }[];
  _count?: { enrollments: number };
}) {
  const listing = release.betaListing;
  if (!listing) return undefined;
  const enrolled = release.enrollments?.some(entry => entry.source === "OPEN");
  if (listing.withdrawnAt) return enrolled ? "joined" : undefined;
  if (!openBetasEnabled() || listing.review === "SUSPENDED") return "unavailable";
  if (enrolled) return "joined";
  const gate = listing.review === "APPROVED" && availability(listing, release._count?.enrollments ?? 0) === "open"
    ? "join" : "unavailable";
  return listing.privateGrantsUntil ? { gate, privateGrantsUntil: listing.privateGrantsUntil } as const : gate;
}
