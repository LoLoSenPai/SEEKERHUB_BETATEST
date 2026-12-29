import type { claimImage } from "@/src/features/ai/upload-approval";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { uploadNormalizedMedia } from "@/src/lib/storage/project-media";
import { normalizeProjectMedia } from "./normalize";
import { hasApprovedMediaReference, lockOwnedMediaProject, queueMediaDeletion, reserveMediaQuota, storeProjectMedia } from "./service";
import { MAX_MEDIA_INPUT_BYTES, parseMediaInput, readBoundedBody, uploadMediaSchema } from "./validation";

export function mediaUploadParams(request: Request) {
  const params = new URL(request.url).searchParams;
  return parseMediaInput(uploadMediaSchema, {
    projectId: params.get("projectId"), kind: params.get("kind"),
    ...(params.has("replaceId") ? { replaceId: params.get("replaceId") } : {}),
  });
}

type ImageApproval = Awaited<ReturnType<typeof claimImage>>;

// Only read the binary body after the caller has checked ownership.
export async function uploadProjectMedia(
  request: Request, userId: string, input: ReturnType<typeof mediaUploadParams>, approval?: ImageApproval,
) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(request.headers.get("content-type") ?? "")) {
    throw new AppError("Use a JPEG, PNG or WebP image.", 415, "INVALID_MEDIA_TYPE");
  }
  const body = await readBoundedBody(request, MAX_MEDIA_INPUT_BYTES);
  approval?.verify(body);
  const normalized = await normalizeProjectMedia(body, input.kind);
  if (!approval) return storeProjectMedia({ userId, ...input, ...normalized });

  // storeProjectMedia resolves implicit replacements inside its own reservation. Check
  // the actual reserved slot under the same lock as the PUT, including empty -> occupied.
  const { target } = approval;
  const { width, height, data } = normalized;
  const reserved = await reserveMediaQuota({
    userId, ...input, replaceId: target.mediaId ?? undefined, width, height, bytes: data.length,
  });
  const { id, kind, position, projectId } = reserved;
  await prisma.$transaction(async tx => {
    await lockOwnedMediaProject(tx, projectId, userId);
    const app = await tx.appProject.findFirst({
      where: { id: projectId, ownerId: userId, name: target.name, androidPackageName: target.packageName, deletedAt: null },
      select: { id: true },
    });
    const [media] = await tx.$queryRaw<typeof reserved[]>`SELECT * FROM "ProjectMedia" WHERE id = ${id} FOR UPDATE`;
    if (!app || !media || media.status !== "PENDING" || media.expiresAt <= new Date() ||
        media.projectId !== input.projectId || media.kind !== input.kind || media.position !== target.position ||
        media.replacesId !== target.mediaId) {
      throw new AppError("The approved image target changed.", 409, "MEDIA_REPLACEMENT_CHANGED");
    }
    if (media.replacesId) {
      const original = await tx.projectMedia.findFirst({
        where: { id: media.replacesId, projectId, kind, position, status: "READY", deletedAt: null },
      });
      if (!original) throw new AppError("The original image changed.", 409, "MEDIA_REPLACEMENT_CHANGED");
      if (await hasApprovedMediaReference(tx, original)) {
        await tx.projectMedia.update({ where: { id: original.id }, data: { status: "RETAINED" } });
      } else {
        await queueMediaDeletion(tx, original);
      }
    }
    const moved = await tx.builderProfile.updateMany({
      where: { userId, status: "ACTIVE", reservedStorageBytes: { gte: media.fileSizeBytes } },
      data: { reservedStorageBytes: { decrement: media.fileSizeBytes }, usedStorageBytes: { increment: media.fileSizeBytes } },
    });
    if (!moved.count) throw new AppError("An active builder account is required.", 403, "BUILDER_REQUIRED");
    // Never retry the PUT. A rollback leaves the pre-existing cleanup task and reservation.
    await approval.complete(tx);
    await uploadNormalizedMedia(media.storageKey, data);
    await tx.projectMedia.update({ where: { id }, data: { status: "READY", readyAt: new Date() } });
    await tx.storageDeletionTask.delete({ where: { storageKey: media.storageKey } });
  }, { timeout: 45_000, maxWait: 5_000 });
  return { id, kind, position, width, height };
}
