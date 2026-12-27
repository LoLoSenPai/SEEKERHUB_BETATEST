import type { Prisma } from "@prisma/client";

export const hour = 3_600_000;

type Alert =
  | { kind: "FEEDBACK" | "BETA_REPORT" | "SITE_FEEDBACK" | "BETA_REVIEW"; subjectId: string }
  | { kind: "APPROVED" | "REJECTED" | "CHANGES_REQUESTED" | "REVISION_CHANGES" | "REVISION_REJECTED" |
      "SUSPENDED" | "RESTORED"; subjectId: string; eventId: string };

export const inboxWindows: Readonly<Record<string, number>> = {
  FEEDBACK: hour,
  BETA_REPORT: 10 * 60_000,
  BETA_REVIEW: 15 * 60_000,
  SITE_FEEDBACK: 30 * 60_000,
};

// Commit the intent with the originating change. No addresses, messages, APK
// links or unlisted listing tokens belong in the outbox.
export async function queueNotification(tx: Prisma.TransactionClient, input: Alert, now = new Date()) {
  const { kind } = input;
  const period = inboxWindows[kind];
  const subjectId = kind !== "FEEDBACK" && period ? null : input.subjectId;
  const event = "eventId" in input ? input.eventId : Math.floor(now.getTime() / period);
  await tx.notificationJob.createMany({
    data: [{ kind, subjectId, dedupeKey: [kind, subjectId, event].join(":"), availableAt: now }],
    skipDuplicates: true,
  });
}

export async function queueTesterActivity(tx: Prisma.TransactionClient, ownerId: string, testerId: string) {
  if (ownerId === testerId) return false;
  const profile = await tx.builderProfile.findUnique({
    where: { userId: ownerId },
    select: { status: true, feedbackEmails: true },
  });
  if (profile?.status !== "ACTIVE" || !profile.feedbackEmails) return false;
  await queueNotification(tx, { kind: "FEEDBACK", subjectId: ownerId });
  return true;
}
