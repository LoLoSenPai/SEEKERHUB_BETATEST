import { getTesterRelease } from "@/src/features/projects/queries";
import { prisma } from "@/src/lib/db";
import { sendTransactionalEmail } from "@/src/lib/email";
import { getServerEnv } from "@/src/lib/env";
import { logger } from "@/src/lib/logger";
import { needsAccountEmail } from "@/src/lib/workspace";
import { retestCheck } from "./retest-access";

export async function notifyFeedbackUpdate(id: string, updatedAt: Date, ready: boolean) {
  try {
    // Recheck consent after the write. Never include report or build content in email.
    const report = await prisma.feedbackReport.findFirst({
      where: { id, updatedAt, notifyByEmail: true },
      select: { releaseId: true, userId: true, targetReleaseId: true, retestInviteOffered: true },
    });
    if (!report) return;
    const original = await getTesterRelease(report.releaseId, report.userId);
    if (!original?.decision.canViewMetadata) return;
    const { user } = original;
    if (user.isAnonymous || !user.emailVerified || needsAccountEmail(user.email)) return;
    if (ready) {
      if (!report.targetReleaseId) return;
      const target = await getTesterRelease(report.targetReleaseId, report.userId);
      if (!target || target.release.projectId !== original.release.projectId) return;
      const { kind } = retestCheck(target.decision);
      if (kind === "blocked" || (kind === "invite" && !report.retestInviteOffered)) return;
    }
    await sendTransactionalEmail({
      to: user.email,
      subject: ready ? "A retest is ready on SeekerHub" : "New feedback reply on SeekerHub",
      text: "Sign in to view the update. You can turn off emails for this report in Feedback.",
      actionLabel: "View feedback",
      actionUrl: new URL("/tester/feedback#" + id, getServerEnv().BETTER_AUTH_URL).href,
    });
  } catch {
    logger.warn("feedback.email_failed");
  }
}
