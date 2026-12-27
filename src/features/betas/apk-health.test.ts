import { beforeEach, describe, expect, it, vi } from "vitest";
import { HEAD } from "@/app/api/releases/[releaseId]/visibility/route";
import { AppError } from "@/src/lib/errors";

const mocks = vi.hoisted(() => ({ find: vi.fn(), check: vi.fn(), secret: "local-only" as string | undefined }));
vi.mock("@/src/lib/db", () => ({ prisma: { release: { findFirst: mocks.find } } }));
vi.mock("@/src/lib/env", () => ({
  getServerEnv: () => ({ CRON_SECRET: mocks.secret, ADMIN_EMAILS: ["admin@example.test"] }),
}));
vi.mock("@/src/lib/session", () => ({ requireBuilderApiSession: vi.fn() }));
vi.mock("@/src/features/betas/stored-apk", () => ({ verifyStoredApk: mocks.check }));
vi.mock("@/src/features/notifications/queue", () => ({ scheduleNotifications: vi.fn() }));

const digest = "f".repeat(64);
const signer = "a".repeat(64);
const releaseId = "cl12345678901234567890123";
function probe(authorization = "Bearer local-only", checksum = digest, id = releaseId) {
  return HEAD(new Request("https://example.test/api/releases/" + id + "/visibility", {
    method: "HEAD", headers: { authorization, "x-apk-sha256": checksum },
  }), { params: Promise.resolve({ releaseId: id }) });
}

describe("read-only APK runtime check", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.secret = "local-only";
    mocks.find.mockResolvedValue({
      project: { androidPackageName: "test.seekerhub" }, buildAsset: { signerSha256: null, storageKey: "private" },
      versionName: "1.0", versionCode: 1,
    });
    mocks.check.mockResolvedValue({ signerSha256: signer, androidDebugCertificate: true });
  });

  it("fails closed before any query on missing secrets, malformed targets or ordinary sessions", async () => {
    expect((await probe("")).status).toBe(404);
    expect((await probe("Bearer wrong")).status).toBe(404);
    expect((await probe(undefined, "invalid")).status).toBe(404);
    expect((await probe(undefined, digest, "invalid")).status).toBe(404);
    mocks.secret = undefined;
    expect((await probe("Bearer undefined")).status).toBe(404);
    expect(mocks.find).not.toHaveBeenCalled();
    expect(mocks.check).not.toHaveBeenCalled();
  });

  it("limits the probe to a known admin APK and never returns its signer, link or contents", async () => {
    const response = await probe();
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("x-apk-check")).toBe("verified-android-debug");
    expect(mocks.find.mock.calls[0][0].where).toMatchObject({
      id: releaseId, status: "PUBLISHED", deletedAt: null, betaListing: null,
      buildAsset: { sha256Checksum: digest, validatedAt: { not: null } },
      project: { deletedAt: null, betaSuspendedAt: null, owner: {
        emailVerified: true, isAnonymous: false, email: { in: ["admin@example.test"] },
        builderProfile: { isAdmin: true, status: "ACTIVE" },
      } },
    });
    expect(mocks.check).toHaveBeenCalledOnce();
    mocks.find.mockResolvedValue(null);
    expect((await probe()).status).toBe(404);
    expect(mocks.check).toHaveBeenCalledOnce();
  });

  it("distinguishes signer mismatch and unavailability without disclosing error details", async () => {
    mocks.find.mockResolvedValue({ project: { androidPackageName: "test" }, buildAsset: { signerSha256: "b".repeat(64) } });
    expect((await probe()).status).toBe(409);
    mocks.check.mockRejectedValue(new AppError("private URL", 503));
    expect((await probe()).status).toBe(503);
    expect((await probe()).body).toBeNull();
  });
});
