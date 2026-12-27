import { z } from "zod";
import { hasUnreadReply } from "@/src/features/feedback/feedback";
import { queueTesterActivity } from "@/src/features/notifications/enqueue";
import { scheduleNotifications } from "@/src/features/notifications/queue";
import { getTesterRelease } from "@/src/features/projects/queries";
import { auth } from "@/src/lib/auth";
import { prisma } from "@/src/lib/db";
import { apiError, AppError } from "@/src/lib/errors";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";

const retestSchema = z.strictObject({
  releaseId: z.string().cuid(),
  fixed: z.boolean(),
  updatedAt: z.iso.datetime(),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
    const id = z.string().cuid().parse((await params).id);
    const { releaseId, fixed, updatedAt } = retestSchema.parse(await request.json().catch(() => null));
    const userId = session.user.id;
    await consumeRateLimit({ request, action: "feedback.retest", ...RATE_LIMITS.feedback, userId, scope: id });
    const report = await prisma.feedbackReport.findFirst({
      where: { id, userId },
      select: { releaseId: true, status: true, targetReleaseId: true, updatedAt: true, repliedAt: true, replyReadAt: true },
    });
    const original = report && await getTesterRelease(report.releaseId, userId);
    if (!report || !original?.decision.canViewMetadata) throw new AppError("Feedback not found.", 404, "NOT_FOUND");
    const stale = new AppError("This retest changed or was already answered. Refresh to see the latest update.", 409, "STALE_REPORT");
    if (report.status !== "READY_TO_RETEST" || report.targetReleaseId !== releaseId ||
        report.updatedAt.getTime() !== Date.parse(updatedAt)) throw stale;

    const target = await getTesterRelease(releaseId, userId);
    const projectId = original.release.projectId;
    if (!target?.decision.canSubmitFeedback || target.release.projectId !== projectId) {
      throw new AppError("This build is no longer available for retesting.", 403, "TARGET_UNAVAILABLE");
    }

    const status = fixed ? "FIXED" : "IN_PROGRESS";
    const time = new Date(Math.max(Date.now(), report.updatedAt.getTime() + 1));
    const notify = await prisma.$transaction(async tx => {
      // Claim this specific request before appending its result, including across simultaneous submissions.
      const live = {
        projectId, status: "PUBLISHED" as const, deletedAt: null,
        project: { deletedAt: null, testerAccesses: { none: { userId, revokedAt: { not: null } } } },
      };
      const result = await tx.feedbackReport.updateMany({
        where: {
          id, userId, updatedAt: report.updatedAt, status: "READY_TO_RETEST", targetReleaseId: releaseId,
          releaseId: report.releaseId, release: live, targetRelease: live,
        },
        data: {
          status, updatedAt: time, testerRepliedAt: time, builderReadAt: null, retestInviteOffered: false,
          ...(hasUnreadReply(report) ? { replyReadAt: time } : {}),
        },
      });
      if (!result.count) throw stale;
      await tx.feedbackRetest.create({ data: { reportId: id, releaseId, fixed, createdAt: time } });
      return queueTesterActivity(tx, original.release.project.ownerId, userId);
    });
    if (notify) scheduleNotifications();
    return Response.json({ id, status });
  } catch (error) {
    return apiError(error, "Unable to save the retest.");
  }
}
