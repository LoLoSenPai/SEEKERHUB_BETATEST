import { createHash } from "node:crypto";
import { createReadStream, statSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { fileTypeFromFile } from "file-type";
import { ApkParseError, readApkManifest } from "./apk-worker";
import { AppError } from "./errors";

const APK_SIGNATURE_MAGIC = Buffer.from("APK Sig Block 42", "ascii");

export function sanitizeObjectName(fileName: string) {
  return basename(fileName).replace(/[^a-zA-Z0-9._-]+/g, "-");
}

export function assertApkName(fileName: string) {
  if (extname(fileName).toLowerCase() !== ".apk") throw new AppError("Only a single .apk file is accepted.", 400, "INVALID_APK_TYPE");
}

async function hashAndDetectSignature(filePath: string) {
  return new Promise<{ sha256Checksum: string; hasV2SignatureBlock: boolean }>((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    let carry = Buffer.alloc(0);
    let hasV2SignatureBlock = false;

    stream.on("data", (rawChunk) => {
      const chunk = typeof rawChunk === "string" ? Buffer.from(rawChunk) : rawChunk;
      hash.update(chunk);
      if (!hasV2SignatureBlock) {
        const scan = Buffer.concat([carry, chunk]);
        hasV2SignatureBlock = scan.includes(APK_SIGNATURE_MAGIC);
        carry = scan.subarray(Math.max(0, scan.length - APK_SIGNATURE_MAGIC.length + 1));
      }
    });
    stream.on("error", reject);
    stream.on("end", () => resolve({ sha256Checksum: hash.digest("hex"), hasV2SignatureBlock }));
  });
}

export async function calculateFileSha256(filePath: string) {
  return (await hashAndDetectSignature(filePath)).sha256Checksum;
}

function integerOrNull(value: string | number | undefined) {
  if (value === undefined) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export async function inspectApkFile(filePath: string) {
  const zip = await readApkManifest(filePath).catch((error: unknown) => {
    if (!(error instanceof ApkParseError)) throw error;
    throw new AppError(
      "We couldn't read this APK or its AndroidManifest.xml. Choose a complete, signed release APK, not an AAB or ZIP.",
      422, "INVALID_APK",
    );
  });
  const checks = await Promise.allSettled([
    fileTypeFromFile(filePath),
    hashAndDetectSignature(filePath),
  ]);
  // Do not return early on one failure while another task still owns the local snapshot.
  const [typeCheck, hashCheck] = checks;
  if (typeCheck.status === "rejected") throw typeCheck.reason;
  if (hashCheck.status === "rejected") throw hashCheck.reason;
  const detectedType = typeCheck.value;
  const hashResult = hashCheck.value;
  const manifest = zip.manifest;

  const packageName = typeof manifest.package === "string" ? manifest.package.trim() : "";
  const versionName = String(manifest.versionName ?? "").trim();
  const versionCode = integerOrNull(manifest.versionCode);
  if (!packageName || !versionName || !versionCode || versionCode <= 0 || versionCode > 2_147_483_647) {
    throw new AppError(
      "The APK manifest is missing or has invalid version details. Rebuild with a package name, versionName and positive versionCode.",
      422, "INVALID_APK_MANIFEST",
    );
  }

  const hasApkSignature = zip.hasV1SignatureFiles || hashResult.hasV2SignatureBlock;
  if (!hasApkSignature) {
    throw new AppError("No APK signature was detected. Sign the release APK with your release key before uploading.", 422, "UNSIGNED_APK");
  }

  return {
    detectedMimeType: detectedType?.mime ?? "application/vnd.android.package-archive",
    fileSizeBytes: BigInt(statSync(filePath).size),
    sha256Checksum: hashResult.sha256Checksum,
    signerSha256: zip.signerSha256 ?? null,
    androidDebugCertificate: zip.androidDebugCertificate ?? null,
    packageName,
    versionName,
    versionCode,
    minSdk: integerOrNull(manifest.usesSdk?.minSdkVersion),
    targetSdk: integerOrNull(manifest.usesSdk?.targetSdkVersion),
    hasApkSignature,
  };
}

export async function inspectApkBuffer(fileBuffer: Buffer) {
  const directory = await mkdtemp(join(tmpdir(), "seekerhub-apk-buffer-"));
  try {
    const filePath = join(directory, "release.apk");
    await writeFile(filePath, fileBuffer, { flag: "wx", mode: 0o600 });
    return await inspectApkFile(filePath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
