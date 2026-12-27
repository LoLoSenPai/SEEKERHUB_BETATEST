import type { BetaListing, Prisma } from "@prisma/client";

// Server-only switch. Existing private builds never depend on this flag.
export function openBetasEnabled() {
  return process.env.PUBLIC_BETAS_ENABLED === "true";
}

export const betaAccessSelect = {
  id: true, mode: true, review: true, maxSeats: true, closesAt: true, closedAt: true,
} as const;

export const betaSnapshotSelect = {
  ...betaAccessSelect, name: true, description: true, publisherName: true, mediaIds: true, testingFocus: true,
} as const;

export function withBetaProfile<T extends {
  project: { name: string; description: string | null; publisherName: string | null };
  betaListing?: Pick<BetaListing, "name" | "description" | "publisherName"> | null;
}>(release: T): T {
  if (!release.betaListing) return release;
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
  accessPolicy: {
    requireInviteAcceptance: false, testerGroupId: null,
    walletEntries: { none: {} }, allowPreviousReleases: false,
  },
} satisfies Prisma.ReleaseWhereInput;

export function testerReleaseScope(): Prisma.ReleaseWhereInput {
  return {
    status: "PUBLISHED", deletedAt: null,
    project: { deletedAt: null, betaSuspendedAt: null },
    OR: [
      { betaListing: null },
      ...(openBetasEnabled() ? [{ ...activeBetaRelease, betaListing: { review: "APPROVED" as const } }] : []),
    ],
  };
}

export function betaGate(release: {
  betaListing?: Pick<BetaListing, "review"> & SeatLimit | null;
  enrollments?: { source: string }[];
  _count?: { enrollments: number };
}) {
  const listing = release.betaListing;
  if (!listing) return undefined;
  if (!openBetasEnabled() || listing.review !== "APPROVED") return "unavailable";
  if (release.enrollments?.some(entry => entry.source === "OPEN")) return "joined";
  return availability(listing, release._count?.enrollments ?? 0) === "open" ? "join" : "unavailable";
}
