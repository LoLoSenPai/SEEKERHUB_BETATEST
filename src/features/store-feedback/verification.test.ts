import { randomBytes } from "node:crypto";
import bs58 from "bs58";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyStoreIdentity } from "./verification";

const identity = { appMint: bs58.encode(randomBytes(32)), wallet: bs58.encode(randomBytes(32)) };
const valid = {
  protocol: 1, packageName: "com.example.puzzle", authority: "collection_authority",
  versionName: "1.0", versionCode: 8, listingMint: bs58.encode(randomBytes(32)),
  apkSha256: "a".repeat(64), certificateSha256: "b".repeat(64),
};
const remote = vi.fn<typeof fetch>();
const unavailable = { ok: false, reason: "UNAVAILABLE" };

describe("server-to-server Store evidence", () => {
  beforeEach(() => {
    remote.mockReset();
    vi.stubGlobal("fetch", remote);
    vi.stubEnv("SEEKERHUB_VERIFICATION_SECRET", "c".repeat(64));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("fails closed before any network call when disabled or given invalid addresses", async () => {
    await expect(verifyStoreIdentity({ ...identity, wallet: "not-an-address" })).rejects.toThrow();
    vi.stubEnv("SEEKERHUB_VERIFICATION_SECRET", "");
    await expect(verifyStoreIdentity(identity)).rejects.toMatchObject({ code: "STORE_DISABLED" });
    expect(remote).not.toHaveBeenCalled();
  });

  it.each([
    { protocol: 2 }, { appMint: valid.listingMint }, { wallet: valid.listingMint }, { requestId: "stale" },
    { checkedAt: new Date(0).toISOString() }, { checkedAt: new Date(Date.now() + 3600000).toISOString() },
    { apkUrl: "https://example.test/never.apk" }, { apkSha256: "abc" }, { certificateSha256: "x".repeat(64) },
    { packageName: "https://example.test" }, { versionCode: 0 }, { versionCode: 2147483648 }, { versionName: "" },
    { listingMint: "bad" }, { authority: "distribution" },
  ])("rejects malformed or mismatched evidence: %j", async override => {
    remote.mockImplementation(async (_, init) => Response.json({
      ...valid, ...JSON.parse(String(init?.body)), checkedAt: new Date().toISOString(), ...override,
    }));
    expect(await verifyStoreIdentity(identity)).toEqual(unavailable);
  });

  it("does not interpret transport or authentication failures as revocation", async () => {
    remote.mockRejectedValueOnce(new Error("provider diagnostics"))
      .mockResolvedValueOnce(Response.json({ code: "NOT_AUTHORITY" }, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ code: "NOT_LISTED" }, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ code: "NOT_LISTED", extra: true }, { status: 404 }))
      .mockResolvedValueOnce(new Response("not JSON", { status: 404 }))
      .mockResolvedValueOnce(Response.json({ data: "x".repeat(5000) }));
    for (let i = 0; i < 6; i++) expect(await verifyStoreIdentity(identity)).toEqual(unavailable);
  });

  it("keeps the publisher verified when optional media is absent or unusable", async () => {
    const banner = "https://r2.solanaappstore.com/live.webp";
    const listing = {
      icon: "http://localhost/icon", banner, description: "x".repeat(4500),
      screenshots: ["javascript:alert(1)", "https://solanamobile.com.other.test/1", banner, null, "not a URL"],
    };
    remote.mockImplementation(async (_, init) => Response.json({
      ...valid, ...JSON.parse(String(init?.body)), checkedAt: new Date().toISOString(), listing,
      verifiedListing: true, listingName: "bad\0name",
    }));
    expect(await verifyStoreIdentity(identity)).toMatchObject({
      ok: true, evidence: { verifiedListing: true, listing: { ...listing, icon: null, screenshots: [banner] } },
    });
  });
});
