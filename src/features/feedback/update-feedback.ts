import { z } from "zod";
import { hasUnreadReply } from "@/src/features/feedback/feedback";
import { notifyFeedbackUpdate } from "@/src/features/feedback/feedback-email";
import { getTesterRelease } from "@/src/features/projects/queries";
import { retestCheck } from "@/src/features/feedback/retest-access";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";

export const feedbackUpdateSchema = z.strictObject({
  status: z.enum(["NEW", "IN_PROGRESS", "READY_TO_RETEST", "FIXED", "CLOSED"]),
  builderReply: z.string().trim().min(1).max(2000).optional(),
  appendReply: z.boolean().optional(),
  targetReleaseId: z.string().cuid().nullish(),
  offerInvite: z.boolean().optional(),
  targetVersionCode: z.number().int().positive().max(2147483647).optional(),
  updatedAt: z.iso.datetime(),
}).refine(body => Boolean(body.targetReleaseId) === (body.targetVersionCode !== undefined));

type FeedbackUpdate = z.output<typeof feedbackUpdateSchema>;
type ProjectMessage = {
  projectId: string;
  builderReply: string;
  updatedAt?: string;
  targetReleaseId?: string;
  targetVersionCode?: number;
  offerInvite?: boolean;
};

export async function updateFeedback(
  request: Request, userId: string, id: string, input: FeedbackUpdate | ProjectMessage,
) {
  await consumeRateLimit({ request, action: "feedback.update", ...RATE_LIMITS.feedback, userId, scope: id });
  const where = {
    id,
    release: {
      ...("projectId" in input ? { projectId: input.projectId } : {}),
      deletedAt: null, project: { ownerId: userId, deletedAt: null },
    },
  };
  const report = await prisma.feedbackReport.findFirst({
    where,
    select: {
      builderReply: true, repliedAt: true, replyReadAt: true, status: true, targetReleaseId: true, updatedAt: true,
      messages: {
        where: { author: "BUILDER" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true },
      },
      release: { select: { projectId: true, project: { select: { slug: true } } } }, notifyByEmail: true,
      releaseId: true, userId: true, retestInviteOffered: true, testerRepliedAt: true, builderReadAt: true,
    },
  });
  if (!report) throw new AppError("Feedback not found.", 404, "NOT_FOUND");

  const stale = new AppError("This report changed. Refresh before saving again.", 409, "STALE_REPORT");
  if (input.updatedAt && report.updatedAt.getTime() !== Date.parse(input.updatedAt)) throw stale;

  const explicitRetest = "projectId" in input && Boolean(input.targetReleaseId);
  const body: Omit<FeedbackUpdate, "updatedAt"> = "status" in input ? input : {
    ...input, status: explicitRetest ? "READY_TO_RETEST" : report.status, appendReply: true,
  };

  // Older clients submit the saved text with every status change.
  const changedReply = body.builderReply !== undefined && (body.appendReply || body.builderReply !== report.builderReply);
  // A standalone message is not a request to renew, revoke or replace an existing invitation.
  const replyOnly = !explicitRetest && changedReply && !body.offerInvite &&
    body.status === report.status && (body.targetReleaseId === undefined || body.targetReleaseId === report.targetReleaseId);
  const targetScope = !replyOnly && body.targetReleaseId ? {
    id: body.targetReleaseId, versionCode: body.targetVersionCode, projectId: report.release.projectId,
    status: "PUBLISHED" as const, deletedAt: null,
  } : null;
  const target = targetScope ? await prisma.release.findFirst({
    where: { ...targetScope, project: where.release.project },
    select: { id: true, versionName: true, versionCode: true },
  }) : null;
  if (targetScope && !target) {
    throw new AppError("This build is unavailable. Refresh and choose a published release.", 409, "STALE_TARGET");
  }
  const ready = !replyOnly && body.status === "READY_TO_RETEST";
  if (replyOnly && report.status === "READY_TO_RETEST") {
    const original = await getTesterRelease(report.releaseId, report.userId);
    if (!original?.decision.canViewMetadata) {
      throw new AppError("This tester can no longer open this report.", 409, "TARGET_UNAVAILABLE");
    }
  }
  if (ready && !target) throw new AppError("Select a published release to request a retest.");
  const sameRetest = ready && report.status === body.status && target?.id === report.targetReleaseId;
  let offer = false;
  if (ready && target) {
    const [original, build] = await Promise.all([
      getTesterRelease(report.releaseId, report.userId), getTesterRelease(target.id, report.userId),
    ]);
    if (!original?.decision.canViewMetadata || build?.release.projectId !== report.release.projectId) {
      throw new AppError("This tester can no longer open this report or build.", 409, "TARGET_UNAVAILABLE");
    }
    const check = retestCheck(build.decision);
    if (check.kind === "blocked") throw new AppError(check.message, 409, "TARGET_UNAVAILABLE");
    offer = check.kind === "invite";
    if (offer && !(body.offerInvite || (sameRetest && report.retestInviteOffered))) {
      throw new AppError("Include a personal invitation to request this retest.", 409, "RETEST_INVITE_NEEDED");
    }
  }
  const requested = ready && (!sameRetest || (offer && !report.retestInviteOffered));
  const unread = Boolean(report.testerRepliedAt && !report.builderReadAt);
  const updatedAt = new Date(Math.max(Date.now(), report.updatedAt.getTime() + 1,
    (report.repliedAt?.getTime() ?? 0) + 1, (report.replyReadAt?.getTime() ?? 0) + 1));
  const cancelling = report.status === "READY_TO_RETEST" && body.status !== report.status;
  // Keep the last read watermark across textless requests so cancelling one can restore a pending message.
  const lastMessageAt = report.messages?.[0]?.createdAt ?? null;
  const restoreMessage = cancelling && !changedReply && hasUnreadReply(report);
  await prisma.$transaction(async tx => {
    const result = await tx.feedbackReport.updateMany({
      where: {
        id, userId: report.userId, releaseId: report.releaseId, updatedAt: report.updatedAt,
        ...(requested && !changedReply ? { replyReadAt: report.replyReadAt } : {}),
        release: {
          deletedAt: null, projectId: report.release.projectId,
          project: {
            ...where.release.project,
            ...(targetScope && target ? {
              releases: { some: { ...targetScope, versionCode: targetScope.versionCode ?? target.versionCode } },
            } : {}),
          },
        },
      },
      data: {
        updatedAt,
        ...(!replyOnly ? { status: body.status } : {}),
        ...(!replyOnly && (offer || report.retestInviteOffered) ? { retestInviteOffered: offer } : {}),
        // An omitted selection preserves historical text without resolving it by name.
        ...(!replyOnly && body.targetReleaseId !== undefined ? {
          targetReleaseId: target?.id ?? null,
          targetVersion: target?.versionName ?? null,
        } : {}),
        ...(changedReply ? { builderReply: body.builderReply } : {}),
        ...(unread && (changedReply || requested) ? { builderReadAt: updatedAt } : {}),
        ...(changedReply ? { repliedAt: updatedAt, replyReadAt: null }
          : requested ? { repliedAt: updatedAt }
          : restoreMessage ? { repliedAt: lastMessageAt } : {}),
      },
    });
    if (!result.count) throw stale;
    if (changedReply && body.builderReply) {
      await tx.feedbackMessage.create({ data: { reportId: id, author: "BUILDER", body: body.builderReply, createdAt: updatedAt } });
    }
  });
  if (report.notifyByEmail && (changedReply || requested)) {
    await notifyFeedbackUpdate(id, updatedAt, requested);
  }
  return report.release;
}
