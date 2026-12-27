import type { NotificationJob, Prisma } from "@prisma/client";
import { activeBetaRelease, openBetasEnabled } from "@/src/features/betas/policy";
import { sendTransactionalEmail } from "@/src/lib/email";
import { getServerEnv } from "@/src/lib/env";
import { needsAccountEmail } from "@/src/lib/workspace";

type Message = { to: string; subject: string; text: string; path: string; actionLabel: string; footer: string };
const moderatorFooter = "You receive these alerts as a SeekerHub moderator. Sign in with an admin account.";
const publisherFooter = "This is a service update about a beta you manage on SeekerHub.";

async function resolveMessage(db: Prisma.TransactionClient, { kind, subjectId }: NotificationJob): Promise<Message | null> {
  const moderator = getServerEnv().MODERATION_EMAIL;
  const id = { id: true } as const;

  if (kind === "SITE_FEEDBACK" || kind === "BETA_REPORT" || kind === "BETA_REVIEW") {
    if (!moderator) throw new Error("Missing moderation mailbox");
    const common = { to: moderator, footer: moderatorFooter };
    if (kind === "SITE_FEEDBACK") {
      const item = await db.siteFeedback.findFirst({ where: { resolvedAt: null }, select: id });
      return item && {
        ...common, subject: "New feedback about SeekerHub", text: "There is a new message in the site feedback inbox.",
        path: "/admin/site-feedback", actionLabel: "View site feedback",
      };
    }
    if (kind === "BETA_REPORT") {
      const report = await db.betaReport.findFirst({ where: { resolvedAt: null }, select: id });
      return report && {
        ...common, subject: "A beta has been reported on SeekerHub", text: "Review unresolved reports before taking action.",
        path: "/admin/betas?view=reports", actionLabel: "Review reports",
      };
    }
    if (!openBetasEnabled()) return null;
    const pending = await db.betaListing.findFirst({
      where: { review: "PENDING", mode: "PUBLIC", withdrawnAt: null, release: activeBetaRelease }, select: id,
    });
    return pending && {
      ...common, subject: "A public beta needs review", text: "Check the submission before it appears in SeekerHub Explore.",
      path: "/admin/betas?view=pending", actionLabel: "Review submissions",
    };
  }

  if (!subjectId) return null;
  const owner = {
    isAnonymous: false, emailVerified: true,
    builderProfile: { status: "ACTIVE" },
  } satisfies Prisma.UserWhereInput;

  if (kind === "FEEDBACK") {
    const user = await db.user.findFirst({
      where: { id: subjectId, ...owner, builderProfile: { status: "ACTIVE", feedbackEmails: true } },
      select: { email: true },
    });
    if (!user || needsAccountEmail(user.email)) return null;
    return {
      to: user.email, subject: "New tester activity on SeekerHub",
      text: "Your testers have sent feedback, a reply or a retest result. Open your inbox to see what changed.",
      path: "/builder/feedback", actionLabel: "View feedback",
      footer: "You opted in to tester updates. Turn off these emails at the top of your Feedback page.",
    };
  }

  if (kind === "SUSPENDED" || kind === "RESTORED") {
    const suspended = kind === "SUSPENDED";
    const project = await db.appProject.findFirst({
      where: { id: subjectId, owner, deletedAt: null, betaSuspendedAt: suspended ? { not: null } : null },
      select: { slug: true, owner: { select: { email: true } } },
    });
    if (!project || needsAccountEmail(project.owner.email)) return null;
    return {
      to: project.owner.email, footer: publisherFooter,
      subject: suspended ? "Distribution paused on SeekerHub" : "Distribution restored on SeekerHub",
      text: suspended ? "An administrator paused distribution for your app. Open the project for details."
        : "An administrator lifted the hold on your app. Public builds still require approval.",
      path: "/builder/apps/" + encodeURIComponent(project.slug), actionLabel: "View project",
    };
  }
  if (kind !== "APPROVED" && kind !== "REJECTED") return null;
  const release = await db.release.findFirst({
    where: {
      id: subjectId, status: "PUBLISHED", deletedAt: null,
      betaListing: { mode: "PUBLIC", review: kind, withdrawnAt: null },
      project: { owner, deletedAt: null, betaSuspendedAt: null },
    },
    select: { project: { select: { slug: true, owner: { select: { email: true } } } } },
  });
  if (!release || needsAccountEmail(release.project.owner.email)) return null;
  const approved = kind === "APPROVED";
  return {
    to: release.project.owner.email, footer: publisherFooter,
    subject: approved ? "Your SeekerHub beta was approved" : "Your SeekerHub beta needs changes",
    text: approved ? "Your public listing was approved. Check its enrollment status and share it with testers."
      : "Open your build to see the review notes and update your listing before resubmitting.",
    path: "/builder/apps/" + encodeURIComponent(release.project.slug) + "/releases/" + encodeURIComponent(subjectId),
    actionLabel: "View build",
  };
}

export async function deliverNotification(db: Prisma.TransactionClient, job: NotificationJob) {
  const message = await resolveMessage(db, job);
  if (!message) return "skipped" as const;
  const { path, footer, ...mail } = message;
  await sendTransactionalEmail({
    ...mail,
    actionUrl: new URL(path, getServerEnv().BETTER_AUTH_URL).href,
    notification: { key: "seekerhub/" + job.id, footer },
  });
  return "sent" as const;
}
