import { z } from "zod";
import { hasUnreadReply } from "@/src/features/feedback/feedback";
import { queueTesterActivity } from "@/src/features/notifications/enqueue";
import { scheduleNotifications } from "@/src/features/notifications/queue";
import { getTesterRelease } from "@/src/features/projects/queries";
import { auth } from "@/src/lib/auth";
import { prisma } from "@/src/lib/db";
import { apiError, AppError } from "@/src/lib/errors";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";

const input = z.strictObject({
  body: z.string().trim().min(1).max(2000),
  updatedAt: z.iso.datetime(),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) throw new AppError("Sign in first.", 401, "AUTH_REQUIRED");
    const id = z.string().cuid().parse((await params).id);
    const { body, updatedAt } = input.parse(await request.json().catch(() => null));
    const userId = session.user.id;
    await consumeRateLimit({ request, action: "feedback.message", ...RATE_LIMITS.feedback, userId, scope: id });
    const report = await prisma.feedbackReport.findFirst({
      where: { id, userId }, select: { releaseId: true, repliedAt: true, replyReadAt: true },
    });
    const original = report && await getTesterRelease(report.releaseId, userId);
    if (!report || !original?.decision.canSubmitFeedback) throw new AppError("This conversation is not available.", 404, "NOT_FOUND");
    const previous = new Date(updatedAt);
    const time = new Date(Math.max(Date.now(), previous.getTime() + 1));
    const notify = await prisma.$transaction(async tx => {
      const result = await tx.feedbackReport.updateMany({
        where: {
          id, userId, updatedAt: previous, status: { not: "CLOSED" },
          release: { deletedAt: null, status: "PUBLISHED", project: {
            deletedAt: null, testerAccesses: { none: { userId, revokedAt: { not: null } } },
          } },
        },
        data: {
          testerRepliedAt: time, builderReadAt: null, updatedAt: time,
          ...(hasUnreadReply(report) ? { replyReadAt: time } : {}),
        },
      });
      if (!result.count) throw new AppError("The conversation changed. Refresh before replying.", 409, "STALE_REPORT");
      await tx.feedbackMessage.create({ data: { reportId: id, author: "TESTER", body, createdAt: time } });
      return queueTesterActivity(tx, original.release.project.ownerId, userId);
    });
    if (notify) scheduleNotifications();
    return Response.json({ id });
  } catch (error) {
    return apiError(error, "Unable to send your message.");
  }
}
