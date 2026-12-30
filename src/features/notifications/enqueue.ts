import type { Prisma } from "@prisma/client";
import { needsAccountEmail } from "@/src/lib/workspace";

export const hour = 3_600_000;
export const activityKinds = ["FEEDBACK", "STORE_FEEDBACK", "STORE_REPLY"];

type Alert =
  | { kind: "FEEDBACK" | "BETA_REPORT" | "SITE_FEEDBACK" | "BETA_REVIEW"; subjectId: string }
  | { kind: "APPROVED" | "REJECTED" | "CHANGES_REQUESTED" | "REVISION_CHANGES" | "REVISION_REJECTED" |
      "SUSPENDED" | "RESTORED"; subjectId: string; eventId: string };

export const inboxWindows: Readonly<Record<string, number>> = {
  FEEDBACK: hour,
  STORE_FEEDBACK: hour,
  STORE_REPLY: hour,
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

export async function queueStoreActivity(tx: Prisma.TransactionClient, input: {
  ownerId: string; testerId: string; publisher: boolean; notifyByEmail: boolean; unreadAt: Date;
}): Promise<boolean> {
  const { ownerId, testerId, publisher, notifyByEmail, unreadAt } = input;
  if (ownerId === testerId || (publisher && !notifyByEmail)) return false;
  const subjectId = publisher ? testerId : ownerId;
  const user = await tx.user.findFirst({
    where: {
      id: subjectId, isAnonymous: false, emailVerified: true,
      ...(!publisher && { builderProfile: { status: "ACTIVE", feedbackEmails: true } }),
    },
    select: { email: true },
  });
  if (!user || needsAccountEmail(user.email)) return false;

  // Keep the first event time so older unread threads cannot revive a read alert.
  const kind = publisher ? "STORE_REPLY" : "STORE_FEEDBACK";
  const now = new Date();
  const dedupeKey = [kind, subjectId, Math.floor(now.getTime() / hour)].join(":");
  const result = await tx.notificationJob.createMany({
    data: [{ kind, subjectId, dedupeKey, createdAt: unreadAt, availableAt: now }],
    skipDuplicates: true,
  });
  return result.count > 0;
}
