import { nanoid } from "nanoid";
import { assertApkName, sanitizeObjectName } from "@/src/lib/apk";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { reserveUploadQuota, releaseUploadReservation } from "@/src/lib/quota";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";
import { createSignedUploadUrl } from "@/src/lib/storage/s3";
import { createUploadSessionSchema } from "@/src/lib/validation";
import { logger } from "@/src/lib/logger";

export async function startReleaseUpload(request: Request, userId: string, prepare?: (input: unknown) => Promise<unknown>) {
  await consumeRateLimit({ request, action: "release.upload", ...RATE_LIMITS.upload, userId });
  const input: unknown = await request.json().catch(() => { throw new AppError("Invalid JSON.", 400, "INVALID_JSON"); });
  const body = createUploadSessionSchema.parse(prepare ? await prepare(input) : input);
  assertApkName(body.fileName);
  if (body.draft.projectId !== body.projectId) {
    throw new AppError("Release draft and upload project do not match.", 400, "PROJECT_SCOPE_MISMATCH");
  }
  const project = await prisma.appProject.findFirst({
    where: { id: body.projectId, ownerId: userId, deletedAt: null },
    select: { id: true },
  });
  if (!project) throw new AppError("Project not found.", 404, "PROJECT_NOT_FOUND");

  if (body.draft.accessPolicy.testerGroupId) {
    const group = await prisma.testerGroup.findFirst({
      where: { id: body.draft.accessPolicy.testerGroupId, projectId: project.id },
    });
    if (!group) throw new AppError("The selected tester group does not belong to this project.", 400, "INVALID_TESTER_GROUP");
  }

  const key = `projects/${body.projectId}/release-upload-sessions/${nanoid()}/${sanitizeObjectName(body.fileName)}`;
  const expiresAt = new Date(Date.now() + 15 * 60_000);
  const uploadSession = await reserveUploadQuota({
    userId,
    projectId: body.projectId,
    bytes: body.fileSize,
    storageKey: key,
    fileName: body.fileName,
    contentType: body.contentType,
    draft: body.draft,
    expiresAt,
  });

  try {
    const uploadUrl = await createSignedUploadUrl({ key, contentType: body.contentType, contentLength: body.fileSize });
    return {
      sessionId: uploadSession.id,
      uploadUrl,
      expiresAt,
      reservedBytes: Number(uploadSession.reservedBytes),
    };
  } catch (error) {
    await releaseUploadReservation(uploadSession.id).catch((cleanupError) => {
      logger.error("upload.reservation_cleanup_failed", { sessionId: uploadSession.id, error: cleanupError });
    });
    throw error;
  }
}
