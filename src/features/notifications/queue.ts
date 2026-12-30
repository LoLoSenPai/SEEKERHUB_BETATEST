import type { NotificationJob, Prisma } from "@prisma/client";
import { after } from "next/server";
import { prisma } from "@/src/lib/db";
import { logger } from "@/src/lib/logger";
import { deliverNotification } from "./delivery";
import { activityKinds, hour, inboxWindows } from "./enqueue";

export { queueNotification } from "./enqueue";

const leaseMs = 120_000;
const maxAttempts = 5;

async function processJob(db: Prisma.TransactionClient, job: NotificationJob, now: Date) {
  const { id, attempts, kind, subjectId } = job;
  const window = inboxWindows[kind];
  const inbox = { subjectId, kind: activityKinds.includes(kind) ? { in: activityKinds } : kind };
  if (window) {
    // Include jobs already leased by another dispatcher. Only the oldest
    // unfinished alert per inbox can be sent, even across adjacent buckets.
    const first = await db.notificationJob.findFirst({
      where: { ...inbox, completedAt: null },
      orderBy: [{ createdAt: "asc" }, { dedupeKey: "asc" }], select: { id: true },
    });
    if (first?.id !== id) return;
  }
  const ready = { id, completedAt: null, attempts, availableAt: { lte: now } };
  // Two simultaneous after() callbacks or a cron retry cannot own the same job.
  const claim = await db.notificationJob.updateMany({
    where: ready, data: { attempts: { increment: 1 }, availableAt: new Date(now.getTime() + leaseMs) },
  });
  if (!claim.count) return;
  const where = { id, completedAt: null, attempts: attempts + 1 };
  let outcome: string;
  try {
    if (attempts >= maxAttempts || now.getTime() - job.createdAt.getTime() >= 20 * hour) {
      outcome = "expired";
    } else {
      if (window) {
        // Collapse backlogs and bursts spanning a clock-hour boundary.
        const recent = await db.notificationJob.findFirst({
          where: { ...inbox, outcome: "sent", completedAt: { gt: new Date(now.getTime() - window) } },
          select: { kind: true, completedAt: true }, orderBy: { completedAt: "desc" },
        });
        // Both publisher alerts point to the same inbox. A tester alert
        // shares the hourly quota, but must not swallow a publisher alert.
        const otherInbox = (recent?.kind === "STORE_REPLY") !== (kind === "STORE_REPLY");
        if (recent?.completedAt && (otherInbox || recent.completedAt < job.createdAt)) {
          await db.notificationJob.updateMany({
            where, data: { availableAt: new Date(recent.completedAt.getTime() + window), attempts },
          });
          return;
        }
        outcome = recent ? "grouped" : await deliverNotification(db, job);
      } else {
        outcome = await deliverNotification(db, job);
      }
    }
  } catch {
    const retry = attempts + 1 < maxAttempts;
    logger.warn("notifications.delivery_failed", { kind, attempt: attempts + 1, retry });
    if (retry) {
      await db.notificationJob.updateMany({
        where, data: { availableAt: new Date(now.getTime() + Math.min(hour * 4, 300_000 * 4 ** attempts)) },
      });
      return;
    }
    outcome = "failed";
  }
  // Reading before delivery must not suppress a later message in this bucket.
  const releaseSlot = outcome === "skipped" && (kind === "STORE_REPLY" || kind === "STORE_FEEDBACK");
  await db.notificationJob.updateMany({
    where, data: { completedAt: new Date(), outcome, ...(releaseSlot && { dedupeKey: "skipped:" + id }) },
  });
}

export async function drainNotifications(limit = 6, db: Prisma.TransactionClient = prisma) {
  const deadline = Date.now() + 15_000;
  const jobs = await db.notificationJob.findMany({
    where: { completedAt: null, availableAt: { lte: new Date() } },
    orderBy: [{ availableAt: "asc" }, { createdAt: "asc" }, { dedupeKey: "asc" }], take: limit,
  });
  for (const job of jobs) {
    if (Date.now() >= deadline) break;
    await processJob(db, job, new Date());
  }
}

export function scheduleNotifications() {
  try {
    after(async () => {
      try {
        await drainNotifications();
      } catch {
        logger.warn("notifications.dispatch_failed");
      }
    });
  } catch {
    // Committed jobs can be picked up by the existing cleanup cron.
    logger.warn("notifications.dispatch_deferred");
  }
}

export async function maintainNotifications(now = new Date()) {
  await drainNotifications(25);
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * hour);
  await prisma.notificationJob.deleteMany({ where: { completedAt: { lt: daysAgo(7) } } });
  await prisma.siteFeedback.deleteMany({ where: { resolvedAt: { lt: daysAgo(90) } } });
  await prisma.trafficDaily.deleteMany({ where: { day: { lt: daysAgo(90) } } });
}
