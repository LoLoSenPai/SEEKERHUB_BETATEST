import { beforeEach, describe, expect, it, vi } from "vitest";
import { releaseAnalyticsClaimScope, summarizeClaims, summarizeIdentities } from "@/src/lib/analytics";

const mocks = vi.hoisted(() => ({
  projects: vi.fn(), release: vi.fn(), stats: vi.fn(),
  claims: vi.fn(), downloads: vi.fn(), views: vi.fn(),
}));
vi.mock("@/src/lib/db", () => ({ prisma: {
  $queryRaw: mocks.stats,
  appProject: { findMany: mocks.projects },
  release: { findFirst: mocks.release },
  inviteClaim: { findMany: mocks.claims },
  downloadEvent: { findMany: mocks.downloads },
  releaseViewEvent: { findMany: mocks.views },
} }));
import { getBuilderDashboard, getReleaseForOwner } from "@/src/features/projects/queries";

const now = new Date("2026-10-31T12:00:00Z");
const account = { isAnonymous: false };
const guest = { isAnonymous: true };
const events = [
  { userId: "wallet", user: account, releaseId: "one" },
  { userId: "wallet", user: account, releaseId: "two" },
  { userId: "guest", user: guest, releaseId: "one" },
  { userId: null, user: null, releaseId: "one" },
];
const claims = [
  { userId: "wallet", grantedAt: now, revokedAt: null },
  { userId: "wallet", grantedAt: now, revokedAt: null },
  { userId: "guest", grantedAt: null, revokedAt: null },
  { userId: "revoked", grantedAt: now, revokedAt: now },
  { userId: "revoked-pending", grantedAt: null, revokedAt: now },
];
const release = { id: "release", projectId: "project", publishedAt: now };

describe("analytics definitions", () => {
  it("deduplicates current user IDs across releases and ignores unidentified events", () => {
    expect(summarizeIdentities(events)).toEqual({ accounts: 1, guests: 1, total: 2 });
    expect(summarizeIdentities([])).toEqual({ accounts: 0, guests: 0, total: 0 });
  });

  it("counts merged guest history only once as a registered / wallet account", () => {
    expect(summarizeIdentities(events.map((event) => event.userId === "guest"
      ? { ...event, userId: "wallet", user: account } : event)))
      .toEqual({ accounts: 1, guests: 0, total: 1 });
  });

  it("keeps pending, non-revoked grants, revoked claims and consumed capacity separate", () => {
    expect(summarizeClaims(claims)).toEqual({ claims: 5, pendingClaims: 1,
      grantedPlaces: 2, revokedClaims: 2, occupiedPlaces: 3, uniqueTesters: 1 });
  });

  it("scopes claims to the app, exact version or granted older-build inheritance", () => {
    expect(releaseAnalyticsClaimScope(release)).toEqual({
      inviteLink: { projectId: "project" },
      OR: [
        { inviteLink: { releaseId: null } },
        { inviteLink: { releaseId: "release" } },
        { grantedAt: { not: null }, inviteLink: { release: {
          publishedAt: { gte: now }, accessPolicy: { allowPreviousReleases: true },
        } } },
      ],
    });
    // No link status/date filter: closing a share link is not entitlement revocation.
    expect(JSON.stringify(releaseAnalyticsClaimScope(release))).not.toMatch(/expiresAt|revokedAt|deletedAt|status/);
  });
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.projects.mockResolvedValue([]);
  mocks.claims.mockResolvedValue(claims);
});

const statsRow = {
  claims: 5n, pendingClaims: 1n, revokedClaims: 2n, grantedPlaces: 2n, occupiedPlaces: 3n,
  uniqueTesters: 1n, uniqueViews: 3n, viewerAccounts: 1n, viewerGuests: 1n,
  downloaderAccounts: 2n, downloaderGuests: 1n, downloads: 8n, feedback: 1n,
  retainedProjectCount: 2n, retainedReleaseCount: 3n,
};

describe("owner analytics query contracts", () => {
  it("returns numeric dashboard stats from one owner-bound aggregate without loading events", async () => {
    const ownerId = "builder's id";
    const projects = [{ releases: [{}, {}] }];
    mocks.projects.mockResolvedValue(projects);
    mocks.stats.mockResolvedValue([statsRow]);
    const result = await getBuilderDashboard(ownerId);
    expect(result.projects).toStrictEqual(projects);
    expect(result.stats).toEqual({
      projectCount: 1, releaseCount: 2, retainedProjectCount: 2, retainedReleaseCount: 3,
      ...summarizeClaims(claims), uniqueViews: 3, viewers: summarizeIdentities(events),
      downloads: 8, uniqueDownloaders: 3, downloaders: { accounts: 2, guests: 1, total: 3 }, feedback: 1,
    });
    expect(mocks.projects.mock.calls[0][0].where).toEqual({ ownerId, deletedAt: null });
    expect(mocks.stats).toHaveBeenCalledTimes(1);
    const [sql, ...params] = mocks.stats.mock.calls[0];
    expect(params).toEqual([ownerId]);
    expect(sql.join("?")).toContain('"ownerId" = ?');
    expect(mocks.views).not.toHaveBeenCalled();
    expect(mocks.downloads).not.toHaveBeenCalled();
    expect(mocks.claims).not.toHaveBeenCalled();
  });

  it("does not truncate large counts or silently round unsafe totals", async () => {
    mocks.stats.mockResolvedValueOnce([{ ...statsRow, downloads: 4_294_967_296n }]);
    expect((await getBuilderDashboard("builder")).stats.downloads).toBe(4_294_967_296);
    mocks.stats.mockResolvedValueOnce([{ ...statsRow, downloads: 9_007_199_254_740_993n }]);
    await expect(getBuilderDashboard("builder")).rejects.toThrow(RangeError);
  });

  it("adds scoped analytics without replacing version-specific invites or event arrays", async () => {
    const source = { ...release, inviteLinks: [{ id: "version-invite" }],
      releaseViewEvents: events, downloadEvents: events };
    mocks.release.mockResolvedValue(source);
    const result = await getReleaseForOwner("app", "release", "builder");
    expect(mocks.release.mock.calls[0][0].where).toEqual({ id: "release", deletedAt: null,
      project: { slug: "app", ownerId: "builder", deletedAt: null } });
    expect(mocks.claims).toHaveBeenCalledExactlyOnceWith({ where: releaseAnalyticsClaimScope(release),
      select: { userId: true, grantedAt: true, revokedAt: true } });
    expect(result?.inviteLinks).toBe(source.inviteLinks);
    expect(result?.downloadEvents).toBe(source.downloadEvents);
    expect(result?.analytics).toMatchObject({ claims: 5, occupiedPlaces: 3, grantedPlaces: 2,
      viewers: { accounts: 1, guests: 1, total: 2 }, downloaders: { total: 2 } });
  });

  it("does not query claims before confirming release ownership", async () => {
    mocks.release.mockResolvedValue(null);
    expect(await getReleaseForOwner("app", "release", "other-builder")).toBeNull();
    expect(mocks.claims).not.toHaveBeenCalled();
  });
});
