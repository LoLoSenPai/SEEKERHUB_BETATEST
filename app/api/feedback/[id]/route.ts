import { z } from "zod";
import { prisma } from "@/src/lib/db";
import { apiError, AppError } from "@/src/lib/errors";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";
import { requireBuilderApiSession } from "@/src/lib/session";

const updateSchema = z.strictObject({
  status: z.enum(["NEW", "IN_PROGRESS", "READY_TO_RETEST", "FIXED", "CLOSED"]),
  builderReply: z.string().trim().min(1).max(2000).optional(),
  targetVersion: z.string().trim().max(32).nullish(),
  updatedAt: z.iso.datetime(),
});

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
      select: { builderReply: true, repliedAt: true },
    });
    if (!report) throw new AppError("Feedback not found.", 404, "NOT_FOUND");

    const changedReply = body.builderReply && body.builderReply !== report.builderReply;
    const result = await prisma.feedbackReport.updateMany({
      where: { ...where, updatedAt: new Date(body.updatedAt) },
      data: {
        status: body.status,
        targetVersion: body.targetVersion === undefined ? undefined : body.targetVersion || null,
        ...(changedReply ? {
          builderReply: body.builderReply,
          repliedAt: new Date(Math.max(Date.now(), (report.repliedAt?.getTime() ?? 0) + 1)),
          replyReadAt: null,
        } : {}),
      },
    });
    if (!result.count) throw new AppError("This report changed. Refresh before saving again.", 409, "STALE_REPORT");
    return Response.json({ id });
  } catch (error) {
    return apiError(error, "Unable to update feedback.");
  }
}
