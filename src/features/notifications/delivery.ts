import type { NotificationJob, Prisma } from "@prisma/client";
import { openBetasEnabled, pendingReviews } from "@/src/features/betas/policy";
import { sendTransactionalEmail } from "@/src/lib/email";
import type { EmailInput } from "@/src/lib/email-template";
import { getServerEnv } from "@/src/lib/env";
import { needsAccountEmail } from "@/src/lib/workspace";
import { emailApp, emailLabel, listingFields } from "./email-app";

type Message = Pick<EmailInput, "to" | "section" | "subject" | "heading" | "text" | "app"> & {
  path: string; actionLabel: string; footer: string; secondary?: { path: string; label: string };
};
const moderatorFooter = "Sign in with an admin account to review this queue.";
const publisherFooter = "You received this update because you manage this app.";

async function resolveMessage(db: Prisma.TransactionClient, { kind, subjectId }: NotificationJob): Promise<Message | null> {
  const moderator = getServerEnv().MODERATION_EMAIL;
  const id = { id: true } as const;

  if (kind === "SITE_FEEDBACK" || kind === "BETA_REPORT" || kind === "BETA_REVIEW") {
    if (!moderator) throw new Error("Missing moderation mailbox");
    const common = { to: moderator, section: "Moderation", footer: moderatorFooter } as const;
    if (kind === "SITE_FEEDBACK") {
      const item = await db.siteFeedback.findFirst({ where: { resolvedAt: null }, select: id });
      return item && {
        ...common, subject: "New website feedback", text: "Read the message and check whether the sender requested a reply.",
        path: "/admin/site-feedback", actionLabel: "View site feedback",
      };
    }
    if (kind === "BETA_REPORT") {
      const report = await db.betaReport.findFirst({ where: { resolvedAt: null }, select: id });
      return report && {
        ...common, subject: "A beta has been reported", text: "Check the report and the listing before deciding whether to pause distribution.",
        path: "/admin/betas?view=reports", actionLabel: "Review reports",
      };
    }
    if (!openBetasEnabled()) return null;
    const where = pendingReviews;
    const count = await db.betaListing.count({ where });
    if (!count) return null;
    const path = "/admin/betas?view=pending";
    if (count > 1) return {
      ...common, subject: `${count} public betas need review`, text: "Review the pending submissions before they appear in Explore.",
      path, actionLabel: "Review submissions",
    };
    const pending = await db.betaListing.findFirst({ where, select: {
      ...listingFields, revision: { select: listingFields }, release: { select: { projectId: true, versionName: true } },
    } });
    const app = pending && await emailApp(db, pending.revision ?? pending, pending.release);
    return app && {
      ...common, app, subject: `${app.label} is ready for review`, heading: "Ready for review",
      text: pending?.revision ? "Review the proposed changes before they replace the approved listing."
        : "Check the build and its public listing before it appears in Explore.",
      path, actionLabel: "Review submission",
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
      to: user.email, section: "Publishing", subject: "New tester activity",
      text: "Check your inbox for new feedback, replies or retest results.",
      path: "/builder/feedback", actionLabel: "View feedback",
      footer: "You can turn off tester updates at the top of your Feedback page.",
    };
  }

  if (kind === "SUSPENDED" || kind === "RESTORED") {
    const suspended = kind === "SUSPENDED";
    const project = await db.appProject.findFirst({
      where: { id: subjectId, owner, deletedAt: null, betaSuspendedAt: suspended ? { not: null } : null },
      select: { name: true, slug: true, owner: { select: { email: true } } },
    });
    if (!project || needsAccountEmail(project.owner.email)) return null;
    return {
      to: project.owner.email, section: "Publishing", footer: publisherFooter,
      subject: `${emailLabel(project.name) || "Your app"}: distribution ${suspended ? "paused" : "restored"}`,
      text: suspended ? "An administrator paused distribution. Open your project to review the details."
        : "The hold has been lifted. Public builds still need approval before they can appear in Explore.",
      path: "/builder/apps/" + encodeURIComponent(project.slug), actionLabel: "View project",
    };
  }
  const approved = kind === "APPROVED";
  const revision = kind === "REVISION_CHANGES" || kind === "REVISION_REJECTED";
  const changes = kind === "CHANGES_REQUESTED" || kind === "REVISION_CHANGES";
  if (!approved && !revision && !changes && kind !== "REJECTED") return null;
  const release = await db.release.findFirst({
    where: {
      id: subjectId, status: "PUBLISHED", deletedAt: null,
      betaListing: {
        mode: "PUBLIC", review: approved || revision ? "APPROVED" : "REJECTED", withdrawnAt: null,
        changesRequested: !revision && changes,
        revision: revision ? { status: changes ? "CHANGES_REQUESTED" : "REJECTED" } : null,
      },
      project: { owner, deletedAt: null, betaSuspendedAt: null },
    },
    select: {
      projectId: true, versionName: true,
      project: { select: { slug: true, owner: { select: { email: true } } } },
      betaListing: { select: { ...listingFields, id: true, revision: { select: listingFields } } },
    },
  });
  if (!release?.betaListing || needsAccountEmail(release.project.owner.email)) return null;
  const app = await emailApp(db, release.betaListing.revision ?? release.betaListing, release);
  const manage = "/builder/apps/" + encodeURIComponent(release.project.slug) + "/releases/" + encodeURIComponent(subjectId);
  const showListing = approved && openBetasEnabled();
  return {
    to: release.project.owner.email, section: "Publishing", footer: publisherFooter, app,
    subject: approved ? `${app.label} has been approved!` : changes ? `${app.label} needs changes` : `${app.label}: submission rejected`,
    heading: approved ? "Your beta is approved" : changes ? "Changes requested" : "Submission rejected",
    text: approved
      ? showListing ? "Check enrollment on your public listing, then share it with your community."
        : "Public listings are currently paused. You can still manage your build."
      : (revision ? "Your approved listing has not changed. " : "") +
        (changes ? "Read the review notes, update your listing and submit it again." : "Read the review notes to see why this submission was rejected."),
    path: showListing ? "/beta/" + encodeURIComponent(release.betaListing.id) : manage,
    actionLabel: showListing ? "View public listing" : approved ? "Manage build" : "View review notes",
    secondary: showListing ? { label: "Manage build", path: manage } : undefined,
  };
}

export async function deliverNotification(db: Prisma.TransactionClient, job: NotificationJob) {
  const message = await resolveMessage(db, job);
  if (!message) return "skipped" as const;
  const { path, secondary, ...mail } = message;
  const origin = getServerEnv().BETTER_AUTH_URL;
  await sendTransactionalEmail({
    ...mail,
    actionUrl: new URL(path, origin).href,
    secondary: secondary && { label: secondary.label, url: new URL(secondary.path, origin).href },
    notification: { key: "seekerhub/" + job.id },
  });
  return "sent" as const;
}
