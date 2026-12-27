import { z } from "zod";
import { notifyFeedbackUpdate } from "@/src/features/feedback/feedback-email";
import { prisma } from "@/src/lib/db";
import { apiError, AppError } from "@/src/lib/errors";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";
import { requireBuilderApiSession } from "@/src/lib/session";

const updateSchema = z.strictObject({
  status: z.enum(["NEW", "IN_PROGRESS", "READY_TO_RETEST", "FIXED", "CLOSED"]),
  builderReply: z.string().trim().min(1).max(2000).optional(),
  targetReleaseId: z.string().cuid().nullish(),
  targetVersionCode: z.number().int().positive().max(2147483647).optional(),
  updatedAt: z.iso.datetime(),
}).refine(body => Boolean(body.targetReleaseId) === (body.targetVersionCode !== undefined));

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user } = await requireBuilderApiSession(request);
    const id = z.string().cuid().parse((await params).id);
    const body = updateSchema.parse(await request.json().catch(() => null));
    await consumeRateLimit({ request, action: "feedback.update", ...RATE_LIMITS.feedback, userId: user.id, scope: id });
    const where = {
      id,
      release: { deletedAt: null, project: { ownerId: user.id, deletedAt: null } },
    };
    const report = await prisma.feedbackReport.findFirst({
      where,
      select: {
        builderReply: true, repliedAt: true, status: true, targetReleaseId: true, updatedAt: true,
        release: { select: { projectId: true } }, notifyByEmail: true,
      },
    });
    if (!report) throw new AppError("Feedback not found.", 404, "NOT_FOUND");

    const stale = new AppError("This report changed. Refresh before saving again.", 409, "STALE_REPORT");
    if (report.updatedAt.getTime() !== Date.parse(body.updatedAt)) throw stale;

    const targetScope = body.targetReleaseId ? {
      id: body.targetReleaseId, versionCode: body.targetVersionCode, projectId: report.release.projectId,
      status: "PUBLISHED" as const, deletedAt: null,
    } : null;
    const target = targetScope ? await prisma.release.findFirst({
      where: { ...targetScope, project: where.release.project },
      select: { id: true, versionName: true },
    }) : null;
    if (body.targetReleaseId && !target) {
      throw new AppError("This build is unavailable. Refresh and choose a published release.", 409, "STALE_TARGET");
    }
    const ready = body.status === "READY_TO_RETEST";
    if (ready && !target) throw new AppError("Select a published release to request a retest.");
    const requested = ready && (report.status !== body.status || target?.id !== report.targetReleaseId);
    const changedReply = body.builderReply !== undefined && body.builderReply !== report.builderReply;
    const updatedAt = new Date(Math.max(Date.now(), report.updatedAt.getTime() + 1));
    const result = await prisma.feedbackReport.updateMany({
      where: {
        id, updatedAt: report.updatedAt,
        release: {
          deletedAt: null,
          project: { ...where.release.project, ...(targetScope ? { releases: { some: targetScope } } : {}) },
        },
      },
      data: {
        updatedAt,
        status: body.status,
        // An omitted selection preserves historical text without resolving it by name.
        ...(body.targetReleaseId !== undefined ? {
          targetReleaseId: target?.id ?? null,
          targetVersion: target?.versionName ?? null,
        } : {}),
        ...(changedReply ? { builderReply: body.builderReply } : {}),
        ...(changedReply || requested ? {
          repliedAt: new Date(Math.max(updatedAt.getTime(), (report.repliedAt?.getTime() ?? 0) + 1)),
          replyReadAt: null,
        } : {}),
      },
    });
    if (!result.count) throw stale;
    if (report.notifyByEmail && (changedReply || requested)) {
      await notifyFeedbackUpdate(id, updatedAt, ready);
    }
    return Response.json({ id });
  } catch (error) {
    return apiError(error, "Unable to update feedback.");
  }
}
