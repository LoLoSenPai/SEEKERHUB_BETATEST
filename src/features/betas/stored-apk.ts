import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuildAsset } from "@prisma/client";
import { inspectApkFile } from "@/src/lib/apk";
import { AppError } from "@/src/lib/errors";
import { logger } from "@/src/lib/logger";
import { downloadObjectToFile, getBucketName } from "@/src/lib/storage/s3";
import { createUploadSessionSchema } from "@/src/lib/validation";

const sha256 = /^[a-f0-9]{64}$/;

async function inspectStoredApk(storageKey: string, fileSizeBytes: bigint) {
  const start = Date.now();
  let stage = "temp";
  try {
    const directory = await mkdtemp(join(tmpdir(), "seekerhub-stored-apk-"));
    try {
      const filePath = join(directory, "release.apk");
      stage = "download";
      await downloadObjectToFile(storageKey, filePath, fileSizeBytes);
      stage = "inspect";
      const metadata = await inspectApkFile(filePath);
      stage = "cleanup";
      return metadata;
    } finally {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : null;
    const reason = typeof code === "string" && [
      "ERR_REQUIRE_ESM", "ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND", "ERR_WORKER_OUT_OF_MEMORY",
      "ENOSPC", "ENOENT", "EACCES", "ECONNRESET", "ETIMEDOUT", "ABORT_ERR",
    ].includes(code) ? code : "unknown";
    logger.warn("apk.stored_verification_failed", { stage, reason, elapsedMs: Date.now() - start });
    const message = stage === "download" ? "We could not retrieve the APK from storage. Your visibility has not changed. Try again later."
      : "APK inspection could not finish. Your visibility has not changed. Try again or contact SeekerHub.";
    throw new AppError(message, 503, "APK_VERIFICATION_FAILED");
  }
}

export async function verifyStoredApk(input: {
  asset: Pick<BuildAsset, "storageKey" | "bucket" | "fileSizeBytes" | "sha256Checksum">;
  packageName: string;
  versionCode: number;
  versionName: string;
}) {
  const { asset, packageName, versionCode, versionName } = input;
  if (asset.bucket !== getBucketName() || !asset.storageKey.trim() ||
      !createUploadSessionSchema.shape.fileSize.safeParse(asset.fileSizeBytes).success ||
      !sha256.test(asset.sha256Checksum)) {
    throw new AppError("The stored APK is unavailable for verification.", 409, "APK_UNAVAILABLE");
  }

  const metadata = await inspectStoredApk(asset.storageKey, asset.fileSizeBytes);
  if (metadata.fileSizeBytes !== asset.fileSizeBytes || metadata.sha256Checksum !== asset.sha256Checksum ||
      metadata.packageName !== packageName || metadata.versionCode !== versionCode || metadata.versionName !== versionName) {
    throw new AppError("The stored APK does not match this release.", 409, "APK_MISMATCH");
  }
  const { signerSha256 } = metadata;
  if (!signerSha256 || !sha256.test(signerSha256)) {
    throw new AppError("We could not verify a supported signing certificate. Use a single-signer release APK or publish privately.", 409, "SIGNER_REQUIRED");
  }
  return { signerSha256, androidDebugCertificate: metadata.androidDebugCertificate };
}
