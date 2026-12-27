import { assertSigner } from "@/src/features/betas/publication";
import { verifyStoredApk } from "@/src/features/betas/stored-apk";
import { withAccessTransaction } from "@/src/lib/access-transaction";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";

export async function verifyDraftApk(userId: string, releaseId: string) {
  const project = {
    ownerId: userId, deletedAt: null, betaSuspendedAt: null,
    owner: { builderProfile: { status: "ACTIVE" as const } },
  };
  const where = { id: releaseId, status: "DRAFT" as const, deletedAt: null, betaListing: null, project };
  const draft = await prisma.release.findFirst({
    where,
    select: {
      projectId: true, updatedAt: true, versionName: true, versionCode: true,
      project: { select: { slug: true, androidPackageName: true, approvedSignerSha256: true } },
      buildAsset: true,
    },
  });
  if (!draft) throw new AppError("Draft not found.", 404, "DRAFT_NOT_FOUND");
  const { buildAsset: asset, versionCode, versionName, project: { androidPackageName: packageName, slug } } = draft;
  if (!asset?.validatedAt || !packageName) throw new AppError("No validated APK on this draft.", 409, "APK_UNAVAILABLE");
  if (asset.signerSha256 && asset.androidDebugCertificate != null) {
    return { slug, androidDebugCertificate: asset.androidDebugCertificate };
  }

  // Stream outside the transaction, then bind the result to the same draft and immutable snapshot.
  const certificate = await verifyStoredApk({ asset, packageName, versionName, versionCode });
  if (certificate.androidDebugCertificate == null) {
    throw new AppError("Could not identify the signing certificate. Keep this build private.", 409, "SIGNER_REQUIRED");
  }
  if ((asset.signerSha256 && asset.signerSha256 !== certificate.signerSha256) ||
      (asset.androidDebugCertificate != null && asset.androidDebugCertificate !== certificate.androidDebugCertificate)) {
    throw new AppError("The stored certificate does not match this draft.", 409, "APK_MISMATCH");
  }
  await withAccessTransaction(async tx => {
    const pin = await tx.betaPackage.findUnique({ where: { packageName } });
    const { approvedSignerSha256 } = draft.project;
    assertSigner({ androidPackageName: packageName, approvedSignerSha256: pin?.signerSha256 ?? approvedSignerSha256 }, certificate.signerSha256);
    const saved = await tx.buildAsset.updateMany({
      where: {
        id: asset.id, releaseId, bucket: asset.bucket, storageKey: asset.storageKey, validatedAt: asset.validatedAt,
        fileSizeBytes: asset.fileSizeBytes, sha256Checksum: asset.sha256Checksum,
        signerSha256: asset.signerSha256, androidDebugCertificate: asset.androidDebugCertificate,
        release: {
          ...where, projectId: draft.projectId, versionCode, versionName, updatedAt: draft.updatedAt,
          project: { ...project, androidPackageName: packageName, approvedSignerSha256 },
        },
      },
      data: certificate,
    });
    if (!saved.count) throw new AppError("The draft changed. Refresh and try again.", 409, "DRAFT_CHANGED");
    await tx.auditLog.create({ data: {
      actorUserId: userId, action: "release.certificate_verified", targetType: "Release", targetId: releaseId,
    } });
  });
  return { slug, androidDebugCertificate: certificate.androidDebugCertificate };
}
