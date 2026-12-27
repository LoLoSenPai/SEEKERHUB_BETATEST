import { createHash } from "node:crypto";
import { stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as worker from "@/src/lib/apk-worker";
import { AppError } from "@/src/lib/errors";
import { downloadObjectToFile } from "@/src/lib/storage/s3";
import { apkFixture } from "@/tests/fixtures/apk";
import { verifyStoredApk } from "./stored-apk";

vi.mock("@/src/lib/storage/s3", () => ({
  getBucketName: () => "builds",
  downloadObjectToFile: vi.fn(),
}));

const bytes = apkFixture();
const asset = {
  storageKey: "private/legacy.apk",
  bucket: "builds",
  fileSizeBytes: BigInt(bytes.length),
  sha256Checksum: createHash("sha256").update(bytes).digest("hex"),
};
const input = { asset, packageName: "com.example.beta", versionCode: 42, versionName: "1.2.3" };
const signer = "ab".repeat(32);
const download = vi.mocked(downloadObjectToFile);

function mockSigner(signerSha256: string) {
  return vi.spyOn(worker, "readApkManifest").mockResolvedValue({
    manifest: { package: input.packageName, versionName: input.versionName, versionCode: input.versionCode },
    hasV1SignatureFiles: true,
    signerSha256,
  });
}

describe("verifyStoredApk", () => {
  beforeEach(() => {
    download.mockReset().mockImplementation(async (_, path) => {
      await writeFile(path, bytes, { flag: "wx" });
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const [, path] of download.mock.calls) {
      await expect(stat(dirname(path))).rejects.toMatchObject({ code: "ENOENT" });
    }
  });

  it("returns only the verified fingerprint and debug hint for the exact stored file and release", async () => {
    const readManifest = mockSigner(signer);
    await expect(verifyStoredApk(input)).resolves.toEqual({ signerSha256: signer, androidDebugCertificate: null });
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith(asset.storageKey, expect.any(String), asset.fileSizeBytes);
    expect(readManifest).toHaveBeenCalledWith(download.mock.calls[0][1]);
  });

  it.each([
    { bucket: "another-bucket" },
    { storageKey: "" },
    { fileSizeBytes: 0n },
    { fileSizeBytes: 5n * 1024n ** 3n + 1n },
    { sha256Checksum: "" },
  ])("rejects invalid storage metadata before downloading: %o", async (changes) => {
    await expect(verifyStoredApk({ ...input, asset: { ...asset, ...changes } }))
      .rejects.toMatchObject({ name: "AppError", code: "APK_UNAVAILABLE" });
    expect(download).not.toHaveBeenCalled();
  });

  it.each([
    { asset: { ...asset, fileSizeBytes: asset.fileSizeBytes + 1n } },
    { asset: { ...asset, sha256Checksum: "0".repeat(64) } },
    { packageName: "com.example.other" },
    { versionCode: 43 },
    { versionName: "1.2.4" },
  ])("rejects a mismatch with the inspected APK: %o", async (changes) => {
    mockSigner(signer);
    await expect(verifyStoredApk({ ...input, ...changes })).rejects.toMatchObject({
      name: "AppError", status: 409, code: "APK_MISMATCH",
    });
  });

  it("does not accept an APK signature marker without a verified certificate", async () => {
    await expect(verifyStoredApk(input)).rejects.toMatchObject({ name: "AppError", code: "SIGNER_REQUIRED" });
  });

  it("rejects a malformed fingerprint even if the worker returned it", async () => {
    mockSigner("not-a-fingerprint");
    await expect(verifyStoredApk(input)).rejects.toMatchObject({ code: "SIGNER_REQUIRED" });
  });

  it.each(["download", "worker"])("hides %s errors and cleans up partial files", async (stage) => {
    const internal = new AppError("Internal path: " + asset.storageKey);
    if (stage === "download") {
      download.mockImplementationOnce(async (_, path) => {
        await writeFile(path, bytes.subarray(0, 8));
        throw internal;
      });
    } else {
      vi.spyOn(worker, "readApkManifest").mockRejectedValue(internal);
    }
    await expect(verifyStoredApk(input)).rejects.toMatchObject({
      name: "AppError", status: 503, code: "APK_VERIFICATION_FAILED",
      message: expect.not.stringContaining(asset.storageKey),
    });
  });
});
