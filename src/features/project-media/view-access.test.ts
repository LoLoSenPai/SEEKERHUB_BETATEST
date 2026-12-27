import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: vi.fn(), rate: vi.fn(), media: vi.fn(), user: vi.fn(), releases: vi.fn(), invite: vi.fn(), hash: vi.fn(), listing: vi.fn() }));
vi.mock("@/src/lib/auth", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("@/src/lib/db", () => ({ prisma: { projectMedia: { findFirst: mocks.media }, user: { findUnique: mocks.user }, release: { findMany: mocks.releases }, inviteLink: { findFirst: mocks.invite }, betaListing: { findFirst: mocks.listing } } }));
vi.mock("@/src/lib/env", () => ({ getServerEnv: () => ({ BETTER_AUTH_URL: "https://app.example" }) }));
vi.mock("@/src/lib/rate-limit", () => ({ consumeRateLimit: mocks.rate }));
vi.mock("@/src/lib/invite", () => ({ hashInviteToken: mocks.hash }));
import { authorizeMediaRenewal } from "./view-access";

function request(headers: Record<string, string> = {}) { return new Request("https://app.example/api/project-media/m/url", { headers }); }
beforeEach(() => {
  vi.resetAllMocks(); mocks.media.mockResolvedValue({ storageKey: "private/key", projectId: "p", project: { ownerId: "owner" } });
  mocks.session.mockResolvedValue(null); mocks.invite.mockResolvedValue(null); mocks.hash.mockReturnValue("hashed-token");
  mocks.user.mockResolvedValue({ wallets: [], testerMemberships: [], testerAccesses: [], inviteClaims: [], deviceProfiles: [] });
  mocks.releases.mockResolvedValue([]);
});

describe("public snapshot URL renewal", () => {
  const listingId = "9a7a78a4-3c62-4534-bf75-f3841da49dec";
  const detail = request({ referer: `https://app.example/beta/${listingId}` });
  beforeEach(() => { vi.stubEnv("PUBLIC_BETAS_ENABLED", "true"); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("binds a retained original to the exact approved public listing and active project", async () => {
    mocks.listing.mockResolvedValue({ id: listingId });
    await expect(authorizeMediaRenewal(detail, "m")).resolves.toBe("private/key");
    expect(mocks.media.mock.lastCall?.[0].where.OR).toEqual([
      { status: "READY" },
      { status: "RETAINED", project: { releases: { some: { betaListing: {
        id: listingId, mode: "PUBLIC", review: "APPROVED", withdrawnAt: null, mediaIds: { has: "m" },
      } } } } },
    ]);
    expect(mocks.listing.mock.lastCall?.[0].where).toMatchObject({
      id: listingId, review: "APPROVED", mediaIds: { has: "m" },
      release: { projectId: "p", status: "PUBLISHED", deletedAt: null, betaListing: { withdrawnAt: null } },
    });
  });
  it("limits Explore renewal to artwork on open public listings", async () => {
    mocks.listing.mockResolvedValue({ id: listingId });
    await expect(authorizeMediaRenewal(request({ referer: "https://app.example/explore" }), "m")).resolves.toBe("private/key");
    expect(mocks.media.mock.lastCall?.[0].where.kind).toEqual({ in: ["ICON", "BANNER"] });
    expect(mocks.listing.mock.lastCall?.[0].where).toMatchObject({
      mode: "PUBLIC", review: "APPROVED", closedAt: null, mediaIds: { has: "m" },
    });
  });
  it("does not fall back to owner or tester rights for a pending replacement on the listing", async () => {
    mocks.listing.mockResolvedValue(null);
    mocks.session.mockResolvedValue({ user: { id: "owner" } });
    await expect(authorizeMediaRenewal(detail, "new")).rejects.toMatchObject({ status: 404 });
    expect(mocks.user).not.toHaveBeenCalled();
    expect(mocks.invite).not.toHaveBeenCalled();
  });
  it.each([
    ["owner", undefined], ["owner", "https://app.example/builder"],
    ["tester", "https://app.example/tester"], [null, "https://app.example/invite/valid-bearer-token-1234567890"],
    [null, `https://evil.example/beta/${listingId}`],
  ])("excludes retained rows for %s with referrer %s", async (user, referer) => {
    mocks.session.mockResolvedValue(user ? { user: { id: user } } : null);
    mocks.media.mockResolvedValue(null);
    await expect(authorizeMediaRenewal(request(referer ? { referer } : {}), "m")).rejects.toMatchObject({ status: 404 });
    expect(mocks.media.mock.lastCall?.[0].where).toEqual({ id: "m", status: "READY", deletedAt: null, project: { deletedAt: null } });
    expect(mocks.listing).not.toHaveBeenCalled();
  });
});

describe("expired image renewal reauthorizes instead of creating public media", () => {
  it("rejects anonymous, cross-origin and missing resources without signing", async () => {
    await expect(authorizeMediaRenewal(request(), "m")).rejects.toMatchObject({ status: 404 });
    await expect(authorizeMediaRenewal(request({ origin: "https://evil.example" }), "m")).rejects.toMatchObject({ status: 404 });
    await expect(authorizeMediaRenewal(request({ "sec-fetch-site": "cross-site" }), "m")).rejects.toMatchObject({ status: 404 });
    mocks.media.mockResolvedValueOnce(null);
    await expect(authorizeMediaRenewal(request(), "m")).rejects.toMatchObject({ status: 404 });
    expect(mocks.media).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "m", status: "READY", deletedAt: null, project: { deletedAt: null } } }));
  });
  it("allows the current owner but not merely an authenticated stranger", async () => {
    mocks.session.mockResolvedValueOnce({ user: { id: "owner" } });
    await expect(authorizeMediaRenewal(request(), "m")).resolves.toBe("private/key");
    mocks.session.mockResolvedValueOnce({ user: { id: "stranger" } });
    await expect(authorizeMediaRenewal(request(), "m")).rejects.toMatchObject({ status: 404 });
  });
  it("uses canViewMetadata rather than download entitlement and honors project revocation", async () => {
    mocks.session.mockResolvedValue({ user: { id: "tester" } });
    mocks.releases.mockResolvedValue([{ id: "r", publishedAt: new Date(), accessPolicy: { requireInviteAcceptance: false, requireLinkedWallet: true, walletEntries: [] } }]);
    // Wallet missing blocks downloads, not metadata in the existing evaluator.
    await expect(authorizeMediaRenewal(request(), "m")).resolves.toBe("private/key");
    mocks.user.mockResolvedValueOnce({ wallets: [], testerMemberships: [], testerAccesses: [{ revokedAt: new Date() }], inviteClaims: [], deviceProfiles: [] });
    await expect(authorizeMediaRenewal(request(), "m")).rejects.toMatchObject({ status: 404 });
    mocks.releases.mockResolvedValue([{ id: "r", publishedAt: new Date(), accessPolicy: { requireInviteAcceptance: true, walletEntries: [] } }]);
    await expect(authorizeMediaRenewal(request(), "m")).rejects.toMatchObject({ status: 404 });
  });
  it("checks actual invite possession, project scope, expiry and revocation on anonymous previews", async () => {
    const token = "valid-bearer-token-1234567890";
    const valid = request({ referer: `https://app.example/invite/${token}` });
    await expect(authorizeMediaRenewal(valid, "m")).rejects.toMatchObject({ status: 404 });
    const invite = { id: "valid-invite", project: { id: "p" }, maxUses: null, _count: { inviteClaims: 1 } };
    mocks.invite.mockResolvedValueOnce(invite);
    await expect(authorizeMediaRenewal(valid, "m")).resolves.toBe("private/key");
    expect(mocks.invite.mock.lastCall?.[0].where).toMatchObject({
      tokenHash: "hashed-token", revokedAt: null, project: { deletedAt: null },
      AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }] }],
      OR: [{ releaseId: null }, { release: { deletedAt: null, status: "PUBLISHED" } }],
    });
    mocks.invite.mockResolvedValueOnce({ ...invite, project: { id: "other" } });
    await expect(authorizeMediaRenewal(valid, "m")).rejects.toMatchObject({ status: 404 });
    mocks.invite.mockResolvedValueOnce({ ...invite, maxUses: 1 });
    await expect(authorizeMediaRenewal(valid, "m")).rejects.toMatchObject({ status: 404 });
    const calls = mocks.invite.mock.calls.length;
    await expect(authorizeMediaRenewal(request({ referer: `https://evil.example/invite/${token}` }), "m")).rejects.toMatchObject({ status: 404 });
    expect(mocks.invite).toHaveBeenCalledTimes(calls);
  });
});
