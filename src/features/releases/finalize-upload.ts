import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Prisma } from "@prisma/client";
import { sessionApproval, type Grant } from "@/src/features/ai/upload-approval";
import { inspectApkFile } from "@/src/lib/apk";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { downloadObjectToFile, getBucketName, headObject, uploadInspectedApk } from "@/src/lib/storage/s3";
import { releaseDraftInputSchema } from "@/src/lib/validation";
import { logger } from "@/src/lib/logger";
import { isTransactionConflict, isUniqueConstraintError } from "@/src/lib/prisma-errors";
import { inspectedApkKey, uploadCleanupAt } from "@/src/lib/quota";

const FINALIZE_LEASE_MS = 10 * 60_000;

type Metadata = Awaited<ReturnType<typeof inspectApkFile>>;

async function finalizeTransaction<T>(action: (tx: Prisma.TransactionClient) => Promise<T>) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(action, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (attempt < 2 && isTransactionConflict(error)) continue;
      throw error;
    }
  }
}

function result(releaseId: string, metadata: Omit<Metadata, "detectedMimeType" | "hasApkSignature"> & { hasApkSignature: boolean }) {
  return {
    releaseId,
    metadata: {
      packageName: metadata.packageName,
      versionName: metadata.versionName,
      versionCode: metadata.versionCode,
      minSdk: metadata.minSdk,
      targetSdk: metadata.targetSdk,
      fileSizeBytes: metadata.fileSizeBytes.toString(),
      sha256Checksum: metadata.sha256Checksum,
      signerSha256: metadata.signerSha256 ?? null,
      androidDebugCertificate: metadata.androidDebugCertificate ?? null,
      signatureMarkerDetected: metadata.hasApkSignature,
    },
  };
}

async function completedResult(storageKey: string, userId: string, projectId?: string) {
  const asset = await prisma.buildAsset.findUnique({
    where: { storageKey },
    include: { release: { include: { project: true } } },
  });
  if (!asset || asset.release.createdById !== userId || asset.release.deletedAt || asset.release.project.deletedAt ||
      (projectId !== undefined && (asset.release.projectId !== projectId || asset.release.project.ownerId !== userId))) {
    throw new AppError("The finalized release is no longer available.", 410, "RELEASE_UNAVAILABLE");
  }
  return result(asset.releaseId, {
    packageName: asset.release.project.androidPackageName!,
    versionName: asset.release.versionName,
    versionCode: asset.release.versionCode,
    minSdk: asset.release.minSdk,
    targetSdk: asset.release.targetSdk,
    fileSizeBytes: asset.fileSizeBytes,
    sha256Checksum: asset.sha256Checksum,
    signerSha256: "signerSha256" in asset && typeof asset.signerSha256 === "string" ? asset.signerSha256 : null,
    androidDebugCertificate: asset.androidDebugCertificate ?? null,
    hasApkSignature: asset.hasApkSignature,
  });
}

async function finalObjectExists(key: string) {
  try {
    await headObject(key);
    return true;
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return false;
    throw error;
  }
}

export async function finalizeReleaseUpload(userId: string, sessionId: string, projectId?: string, ask?: Grant) {
  let lease: Date | null = null;
  let approvalId: string | undefined;
  let directory: string | null = null;
  try {
    const upload = await prisma.releaseUploadSession.findFirst({
      where: { id: sessionId, userId, projectId, project: { ownerId: userId, deletedAt: null } },
      include: { project: true },
    });
    if (!upload || upload.project.deletedAt || (projectId !== undefined &&
        (upload.projectId !== projectId || upload.userId !== userId || upload.project.ownerId !== userId))) {
      throw new AppError("Upload session not found.", 404, "UPLOAD_NOT_FOUND");
    }
    const sessionWhere = { id: upload.id, userId, projectId: upload.projectId };
    const approved = await sessionApproval(upload, ask);
    approvalId = approved?.id;
    const finalKey = inspectedApkKey(upload.projectId, upload.id);
    if (upload.completedAt) return await completedResult(finalKey, userId, projectId);
    if (upload.reservationReleasedAt || upload.expiresAt <= new Date()) {
      throw new AppError("Upload session expired.", 410, "UPLOAD_EXPIRED");
    }
    if (!upload.expectedSize || upload.expectedSize <= 0n || upload.expectedSize > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new AppError("Upload size reservation is missing or invalid.", 400);
    }
    const draft = releaseDraftInputSchema.parse(upload.draftJson);
    if (projectId !== undefined && draft.projectId !== projectId) {
      throw new AppError("Release draft and upload project do not match.", 400, "PROJECT_SCOPE_MISMATCH");
    }
    const expectedSize = upload.expectedSize;

    const claimedAt = new Date();
    const cleanupAt = uploadCleanupAt(upload.expiresAt);
    const claimed = await prisma.$transaction(async (tx) => {
      const claim = await tx.releaseUploadSession.updateMany({
        where: {
          ...sessionWhere,
          completedAt: null,
          reservationReleasedAt: null,
          OR: [{ finalizingAt: null }, { finalizingAt: { lte: new Date(claimedAt.getTime() - FINALIZE_LEASE_MS) } }],
          expiresAt: { gt: claimedAt },
        },
        data: { finalizingAt: claimedAt },
      });
      if (!claim.count) return false;
      const current = await tx.releaseUploadSession.findUniqueOrThrow({ where: { id: upload.id } });
      const extra = expectedSize * 2n - current.reservedBytes;
      if (extra > 0n) {
        const profile = await tx.builderProfile.findUnique({ where: { userId } });
        if (!profile || profile.status !== "ACTIVE") throw new AppError("An active builder account is required.", 403);
        if (profile.usedStorageBytes + profile.reservedStorageBytes + extra > profile.maxStorageBytes) {
          throw new AppError("Finalizing requires capacity for both staging and inspected APK bytes.", 413, "STORAGE_QUOTA_EXCEEDED");
        }
        const reserved = await tx.builderProfile.updateMany({
          where: {
            userId,
            usedStorageBytes: profile.usedStorageBytes,
            reservedStorageBytes: profile.reservedStorageBytes,
          },
          data: { reservedStorageBytes: { increment: extra } },
        });
        if (!reserved.count) throw new AppError("Storage quota changed; retry finalization.", 409, "QUOTA_CONFLICT");
        await tx.releaseUploadSession.update({
          where: { id: upload.id }, data: { reservedBytes: current.reservedBytes + extra },
        });
      }
      // Persist cleanup intent before object writes. A committed draft removes only the
      // orphan-final task; otherwise both staging and unreferenced final bytes are collectible.
      for (const [storageKey, resourceType] of [[upload.storageKey, "UploadStaging"], [finalKey, "UploadFinal"]]) {
        await tx.storageDeletionTask.upsert({
          where: { storageKey },
          create: { storageKey, resourceType, resourceId: upload.id, scheduledFor: cleanupAt },
          update: { status: "PENDING", scheduledFor: cleanupAt, completedAt: null, attempts: 0, lastError: null },
        });
      }
      return true;
    });
    if (!claimed) {
      const current = await prisma.releaseUploadSession.findUnique({ where: sessionWhere });
      if (current?.completedAt) return await completedResult(finalKey, userId, projectId);
      throw new AppError("Upload finalization is already in progress or expired.", 409, "UPLOAD_FINALIZING");
    }
    lease = claimedAt;

    directory = await mkdtemp(join(tmpdir(), "seekerhub-apk-"));
    const filePath = join(directory, "release.apk");
    // Recover the immutable snapshot after a lost response, not a replaced staging object.
    const recoverFinal = await finalObjectExists(finalKey);
    await downloadObjectToFile(recoverFinal ? finalKey : upload.storageKey, filePath, expectedSize);
    const metadata = await inspectApkFile(filePath).catch((error: unknown) => {
      if (error instanceof AppError) throw error;
      logger.error("upload.inspection_failed", { sessionId, error });
      throw new AppError("APK inspection is temporarily unavailable. Retry validation without uploading again.", 503, "APK_INSPECTION_FAILED");
    });
    // Keep retries consistent while a pre-migration Prisma client is still serving uploads.
    const signerFields = "signerSha256" in Prisma.BuildAssetScalarFieldEnum
      ? { signerSha256: metadata.signerSha256 ?? null }
      : {};
    if (metadata.fileSizeBytes !== expectedSize) {
      throw new AppError("The downloaded APK size does not match the reserved upload.", 400, "UPLOAD_SIZE_MISMATCH");
    }
    // The type detector may report a signed Android archive as a generic ZIP.
    if (approved && (!metadata.hasApkSignature ||
        !["application/vnd.android.package-archive", "application/zip"].includes(metadata.detectedMimeType))) {
      throw new AppError("The approved file must be a signed APK.", 400, "INVALID_APK_TYPE");
    }
    if (approved && metadata.sha256Checksum !== approved.sha256) {
      throw new AppError("The APK does not match the approved SHA-256.", 409, "UPLOAD_DIGEST_MISMATCH");
    }
    if (approved && approved.expiresAt <= new Date()) {
      throw new AppError("The upload approval expired.", 410, "UPLOAD_APPROVAL_EXPIRED");
    }
    if (!recoverFinal) {
      // Upload the same private local snapshot that was hashed and inspected, never an S3 copy.
      await uploadInspectedApk({ key: finalKey, filePath, ...metadata, contentType: metadata.detectedMimeType });
    }

    const release = await finalizeTransaction(async (tx) => {
      const project = await tx.appProject.findFirst({
        where: { id: upload.projectId, ownerId: userId, deletedAt: null },
      });
      if (!project) throw new AppError("Project not found.", 404, "PROJECT_NOT_FOUND");
      approved?.checkProject(project);
      if (project.androidPackageName && project.androidPackageName !== metadata.packageName) {
        throw new AppError(
          `This project is bound to ${project.androidPackageName}; the uploaded APK contains ${metadata.packageName}.`,
          409, "ANDROID_PACKAGE_MISMATCH",
        );
      }
      const current = await tx.releaseUploadSession.updateMany({
        where: { ...sessionWhere, completedAt: null, reservationReleasedAt: null, finalizingAt: claimedAt },
        data: { completedAt: new Date(), finalizingAt: null, reservedBytes: expectedSize },
      });
      if (!current.count) throw new AppError("Upload finalization lease was lost.", 409, "UPLOAD_LEASE_LOST");
      await approved?.complete(tx);
      if (draft.accessPolicy.testerGroupId) {
        const group = await tx.testerGroup.findFirst({
          where: { id: draft.accessPolicy.testerGroupId, projectId: project.id },
        });
        if (!group) throw new AppError("Tester group not found in this project.", 400, "INVALID_TESTER_GROUP");
      }
      const createdRelease = await tx.release.create({
        data: {
          projectId: project.id,
          createdById: userId,
          versionName: metadata.versionName,
          versionCode: metadata.versionCode,
          minSdk: metadata.minSdk,
          targetSdk: metadata.targetSdk,
          changelog: draft.changelog,
          invitationDraft: draft.invitation
            ? { ...draft.invitation, testerGroupId: draft.accessPolicy.testerGroupId ?? null }
            : Prisma.DbNull,
          status: "DRAFT",
        },
      });
      await tx.appProject.update({ where: { id: project.id }, data: { androidPackageName: metadata.packageName } });
      await tx.buildAsset.create({
        data: {
          releaseId: createdRelease.id,
          storageKey: finalKey,
          bucket: getBucketName(),
          originalFileName: upload.originalFileName,
          contentType: metadata.detectedMimeType,
          fileSizeBytes: metadata.fileSizeBytes,
          sha256Checksum: metadata.sha256Checksum,
          ...signerFields,
          androidDebugCertificate: metadata.androidDebugCertificate ?? null,
          hasApkSignature: metadata.hasApkSignature,
          validatedAt: new Date(),
        },
      });
      await tx.accessPolicy.create({
        data: {
          releaseId: createdRelease.id,
          requireInviteAcceptance: draft.accessPolicy.requireInviteAcceptance,
          testerGroupId: draft.accessPolicy.testerGroupId || null,
          requireLinkedWallet: draft.accessPolicy.requireLinkedWallet,
          requireSolanaMobile: draft.accessPolicy.requireSolanaMobile,
          requireVerifiedSeeker: draft.accessPolicy.requireVerifiedSeeker,
          allowPreviousReleases: draft.accessPolicy.allowPreviousReleases,
          walletEntries: { create: draft.accessPolicy.walletAllowlist.map((address) => ({ address })) },
        },
      });
      // Staging remains reserved until delayed deletion succeeds: its PUT can still be replayed.
      await tx.builderProfile.update({
        where: { userId },
        data: {
          usedStorageBytes: { increment: metadata.fileSizeBytes },
          reservedStorageBytes: { decrement: metadata.fileSizeBytes },
        },
      });
      await tx.storageDeletionTask.deleteMany({ where: { storageKey: finalKey } });
      await tx.auditLog.create({
        data: {
          actorUserId: userId,
          action: "release.draft_created",
          targetType: "Release",
          targetId: createdRelease.id,
          metadataJson: { packageName: metadata.packageName, versionCode: metadata.versionCode },
        },
      });
      return createdRelease;
    }).catch(async (error: unknown) => {
      if (!isUniqueConstraintError(error)) throw error;
      // Check after rollback: a concurrent upload can win the unique index race.
      const existing = await prisma.release.findFirst({
        where: {
          projectId: upload.projectId, versionCode: metadata.versionCode,
          project: { ownerId: userId, deletedAt: null },
        },
        select: { deletedAt: true },
      });
      if (!existing) throw error;
      if (existing.deletedAt) {
        throw new AppError(
          `Android versionCode ${metadata.versionCode} is reserved by a build in Trash. Retry validation after permanent deletion, or choose an APK with a higher versionCode.`,
          409, "VERSION_CODE_IN_TRASH",
        );
      }
      throw new AppError(
        `This app already has a build with Android versionCode ${metadata.versionCode}. Open Builds to use it, or choose an APK with a higher versionCode.`,
        409, "VERSION_CODE_IN_USE",
      );
    });
    return result(release.id, { ...metadata, signerSha256: signerFields.signerSha256 ?? null });
  } catch (error) {
    if (lease) {
      // Close the logical slot only. The signed PUT can still be replayed, so
      // keep both reservations and the original delayed cleanup tasks intact.
      const rejectedApk = error instanceof AppError && (error.status === 422 ||
        ["UPLOAD_SIZE_MISMATCH", "INVALID_APK_TYPE", "UPLOAD_DIGEST_MISMATCH", "ANDROID_PACKAGE_MISMATCH"].includes(error.code));
      const releaseLease = {
        where: { id: sessionId, userId, projectId, completedAt: null, finalizingAt: lease },
        data: { finalizingAt: null, ...(rejectedApk ? { expiresAt: lease } : {}) },
      };
      const terminal = approvalId && error instanceof AppError && error.status < 500 &&
        !["UPLOAD_LEASE_LOST", "QUOTA_CONFLICT"].includes(error.code);
      // Only the lease holder may fail this action. Transient errors keep the binding for a retry.
      const cleanup = terminal ? prisma.$transaction(async tx => {
        const released = await tx.releaseUploadSession.updateMany(releaseLease);
        if (released.count) await tx.aiAction.updateMany({
          where: { id: approvalId, uploadSessionId: sessionId, status: "PROCESSING" },
          data: { status: "FAILED", payload: {} },
        });
        return released;
      }) : prisma.releaseUploadSession.updateMany(releaseLease);
      const released = await cleanup.catch((cleanupError) => {
        logger.error("upload.lease_cleanup_failed", { sessionId, error: cleanupError });
        return null;
      });
      if (rejectedApk && !released?.count) {
        // A newer lease may already have finalized different staging bytes.
        throw new AppError("Could not confirm the upload status. Retry APK validation.", 409, "UPLOAD_LEASE_LOST");
      }
    }
    throw error;
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch((error) => {
      logger.error("upload.local_cleanup_failed", { sessionId, error });
    });
  }
}
