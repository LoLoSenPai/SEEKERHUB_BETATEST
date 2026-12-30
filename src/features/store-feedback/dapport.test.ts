import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dapportTarget, distributionUrl } from "./dapport";

const app = { appMint: "1".repeat(32), packageName: "com.example.app" };
const listing = { ...app, slug: "orchid-run" };
const fetchListing = vi.fn();

describe("Dapport handoff", () => {
  beforeEach(() => {
    vi.stubEnv("DAPPORT_BRIDGE_ENABLED", "true");
    vi.stubEnv("STORE_IMPORT_ENABLED", "true");
    vi.stubEnv("SEEKERHUB_VERIFICATION_SECRET", "f".repeat(64));
    vi.stubGlobal("fetch", fetchListing.mockReset());
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("accepts only a well-formed mint and package, never actions or wallet addresses", () => {
    expect(dapportTarget(app)).toEqual(app);
    for (const values of [{ appMint: "bad" }, { packageName: "bad" }, { appMint: [app.appMint] },
      { wallet: "untrusted" }, { isPublic: "true" }, { redirect: "/other" }]) {
      expect(dapportTarget({ ...app, ...values })).toBeNull();
    }
  });

  it("does not fetch when the bridge is off or the identity invalid", async () => {
    expect(await distributionUrl({ ...app, appMint: "bad" })).toBeNull();
    vi.stubEnv("DAPPORT_BRIDGE_ENABLED", "false");
    expect(await distributionUrl(app)).toBeNull();
    expect(fetchListing).not.toHaveBeenCalled();
  });

  it("uses only the official Dapport catalogue and no credentials", async () => {
    fetchListing.mockResolvedValueOnce(Response.json(listing));
    expect(await distributionUrl(app)).toBe("https://dapport.app/apps/orchid-run");
    expect(fetchListing).toHaveBeenCalledWith(
      new URL("https://dapport.app/api/v1/integrations/seekerhub/listing?" + new URLSearchParams(app)),
      { cache: "no-store", credentials: "omit", redirect: "error", signal: expect.any(AbortSignal) },
    );
  });

  it("drops revoked, failed, malformed, oversized or mismatched listings", async () => {
    for (const override of [{ packageName: "wrong.example" }, { appMint: "1".repeat(31) + "2" }, { slug: "../download" },
      { slug: "https://wrong.test" }, { slug: "x".repeat(2000) }, { apkUrl: "private" }]) {
      fetchListing.mockResolvedValueOnce(Response.json({ ...listing, ...override }));
      expect(await distributionUrl(app)).toBeNull();
    }
    fetchListing.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(Response.json(listing, { status: 404 }));
    expect(await distributionUrl(app)).toBeNull();
    expect(await distributionUrl(app)).toBeNull();
  });
});
