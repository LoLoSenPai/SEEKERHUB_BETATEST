import type { FeedbackStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { isTransactionConflict } from "@/src/lib/prisma-errors";
import { needsAccountEmail } from "@/src/lib/workspace";
import { queueStoreActivity } from "@/src/features/notifications/enqueue";
import { isStoreImportEnabled } from "./enabled";
import { inboxFilters, threadActivity } from "./inbox";
import { refreshStoreLink } from "./links";
import { feedbackPath, type GameEntry } from "./game-links";
import { entryLimit, fullCode, repliesFull, threadCapacity } from "./live-capacity";
import type { LivePage } from "./live-types";
import { storeContext } from "./policy";

const idSchema = z.uuidv4();
const text = (min: number, max: number) => z.string().trim().min(min).max(max).refine(s => !s.includes("\0"));
const versionCode = z.int32().positive();
const thread = { threadId: idSchema, updatedAt: z.iso.datetime() };
export const liveAction = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("create"), versionCode, title: text(3, 120), description: text(5, 4000),
    notifyByEmail: z.boolean().optional(),
    type: z.enum(["BUG", "IDEA", "INSTALLATION", "GENERAL"]), installedVersion: text(0, 80).optional(),
  }),
  z.strictObject({ action: z.literal("reply"), ...thread, body: text(1, 2000) }),
  z.strictObject({ action: z.literal("retest"), ...thread, versionCode }),
  z.strictObject({ action: z.enum(["confirm", "still_broken", "close", "reopen"]), ...thread }),
  z.strictObject({ action: z.literal("read"), ...thread }),
  z.strictObject({ action: z.literal("notifications"), ...thread, enabled: z.boolean() }),
]);
type Action = z.infer<typeof liveAction>;
type Channel = Awaited<ReturnType<typeof storeContext>>;
export type LiveContext = Extract<Channel, { stale: false }>;
const missing = () => new AppError("This feedback page is unavailable.", 404, "LIVE_NOT_FOUND");
const conflict = () => new AppError("The version or conversation changed. Reload before continuing.", 409, "LIVE_CONFLICT");
const refreshing = new Map<string, Promise<unknown>>();

function withLive<T>(id: string, sessionId: string | null, work: (tx: Prisma.TransactionClient, ctx: LiveContext) => Promise<T>,
  allowRefresh = false) {
  if (!idSchema.safeParse(id).success) return Promise.reject(missing());
  return withVerifiedStore(tx => storeContext(tx, { liveId: id }, sessionId), work, allowRefresh);
}

export async function withVerifiedStore<T>(
  authorize: (tx: Prisma.TransactionClient) => Promise<Channel>,
  work: (tx: Prisma.TransactionClient, ctx: LiveContext) => Promise<T>,
  allowRefresh: boolean,
) {
  if (!isStoreImportEnabled()) throw missing();
  for (let attempt = 0; attempt < 2; attempt++) {
    const run = () => prisma.$transaction(async tx => {
      const ctx = await authorize(tx);
      if (!ctx) throw missing();
      if (ctx.stale) return ctx;
      return { stale: false, value: await work(tx, ctx) } as const;
    }, { isolationLevel: "Serializable" });
    // A read receipt can race a reply on the same row. Only retry an aborted
    // transaction; authorization and the submitted revision are checked again.
    const result = await run().catch(error => {
      if (!isTransactionConflict(error)) throw error;
      return run().catch(retry => {
        if (isTransactionConflict(retry)) throw conflict();
        throw retry;
      });
    });
    if (!result.stale) return result.value;
    if (!allowRefresh) throw new AppError("Check the Store listing again.", 409, "LIVE_STALE");
    if (attempt) throw conflict();
    // Coalesce concurrent stale reads. No network request inside a DB transaction.
    const { projectId } = result;
    let pending = refreshing.get(projectId);
    if (!pending) {
      pending = refreshStoreLink(projectId).finally(() => refreshing.delete(projectId));
      refreshing.set(projectId, pending);
    }
    await pending;
  }
  throw conflict();
}

export function refreshLive(id: string, sessionId: string | null) {
  return withLive(id, sessionId, async () => true, true);
}

function participant(ctx: LiveContext) {
  if (!ctx.userId) throw missing();
  return { projectId: ctx.projectId, ...(!ctx.publisher && { userId: ctx.userId }) };
}

const pageSize = 10;
export const screenshotCutoff = () => new Date(Date.now() - 30 * 86400_000);
export function getLivePage(id: string, sessionId: string | null, before?: string, entry?: GameEntry,
  inbox?: LivePage["inbox"], focus?: string) {
  return withLive<LivePage & { publicMint?: string }>(id, sessionId, async (tx, ctx) => {
    const { link, version, userId, publisher } = ctx;
    const where = userId ? participant(ctx) : null;
    // Keep the cursor valid even when the previous page has just been read.
    const cursor = before && where && idSchema.safeParse(before).success
      ? await tx.storeThread.findFirst({ where: { ...where, id: before }, select: { id: true, updatedAt: true } })
      : null;
    if (before && !cursor) throw missing();
    const select = {
      id: true, title: true, type: true, installedVersion: true, description: true, status: true,
      unreadAt: true, lastAuthor: true, notifyByEmail: !publisher,
      versionCode: true, createdAt: true, updatedAt: true, observed: { select: { versionName: true } },
      retestVersionCode: true, retest: { select: { versionName: true } }, screenshot: { select: { createdAt: true } },
      messages: {
        take: entryLimit,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, author: true, createdAt: true, body: true },
      },
    } satisfies Prisma.StoreThreadSelect;
    const rows = !where ? [] : await tx.storeThread.findMany({
      where: {
        ...where,
        ...(inbox && { AND: inboxFilters(publisher)[inbox] }),
        ...(cursor && { OR: [
          { updatedAt: { lt: cursor.updatedAt } }, { updatedAt: cursor.updatedAt, id: { lt: cursor.id } },
        ] }),
      },
      take: pageSize + 1, orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      select,
    });
    // A reply can leave the inbox or move before its cursor. Keep one
    // authorized thread in view without changing the filtered page boundary.
    const page = rows.slice(0, pageSize);
    const focused = focus && where && idSchema.safeParse(focus).success
      ? page.find(row => row.id === focus) ?? await tx.storeThread.findFirst({ where: { ...where, id: focus }, select })
      : null;
    const visible = focused ? [focused, ...page.filter(row => row.id !== focused.id)] : page;
    return {
      id, name: link.listingName ?? link.packageName, packageName: link.packageName, isPublic: link.isPublic,
      canSubmitFeedback: ctx.canSubmitFeedback,
      listingDescription: link.listingDescription, listingIcon: link.listingIcon,
      listingBanner: link.listingBanner, listingScreenshots: link.listingScreenshots,
      publicMint: link.isPublic ? link.appMint : undefined,
      versionName: version.versionName, versionCode: version.versionCode,
      role: publisher ? "publisher" : userId ? "tester" : "visitor",
      entry, inbox, before: cursor?.id, focusedId: focused?.id,
      canNotify: !!userId && !publisher && await canEmailTester(tx, userId),
      signInUrl: "/sign-in?returnTo=" + encodeURIComponent(feedbackPath(id, entry)),
      backUrl: publisher ? "/builder/apps/" + link.project.slug : userId ? "/tester/feedback" : "/",
      nextCursor: rows.length > pageSize ? rows[pageSize - 1].id : null,
      threads: visible.map(({ observed, retest, screenshot, unreadAt, lastAuthor, notifyByEmail, ...r }) => ({
        ...threadActivity({ status: r.status, lastAuthor, unreadAt }, publisher),
        ...(!publisher && { notifyByEmail }),
        ...r, versionName: observed.versionName, retestVersionName: retest?.versionName ?? null,
        hasScreenshot: !!screenshot && screenshot.createdAt > screenshotCutoff(),
        createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
        messages: r.messages.map(m => ({ ...m, createdAt: m.createdAt.toISOString() })),
      })),
    };
  });
}

export function readLiveScreenshot(id: string, sessionId: string, threadId: string) {
  return withLive(id, sessionId, async (tx, ctx) => {
    if (!idSchema.safeParse(threadId).success) throw missing();
    const row = await tx.storeScreenshot.findFirst({
      where: { threadId, thread: participant(ctx), createdAt: { gt: screenshotCutoff() } }, select: { webp: true },
    });
    if (!row) throw missing();
    return row.webp;
  });
}

async function canEmailTester(tx: Prisma.TransactionClient, id: string) {
  const user = await tx.user.findUnique({
    where: { id, isAnonymous: false, emailVerified: true }, select: { email: true },
  });
  return !!user && !needsAccountEmail(user.email);
}

async function checkOptIn(tx: Prisma.TransactionClient, userId: string) {
  if (!await canEmailTester(tx, userId)) throw new AppError("Verify your email address to receive updates.", 403);
}

async function createThread(tx: Prisma.TransactionClient, ctx: LiveContext, input: Extract<Action, {action: "create"}>, webp?: Uint8Array) {
  const { projectId, userId } = ctx;
  if (!userId || !ctx.canSubmitFeedback) throw missing();
  if (input.notifyByEmail) await checkOptIn(tx, userId);
  if (webp) {
    await tx.$queryRaw`SELECT id FROM "AppProject" WHERE id = ${projectId} FOR UPDATE`;
    const count = await tx.storeScreenshot.count({ where: { thread: { projectId } } });
    if (count >= 50) throw new AppError("Screenshot limit reached. Remove the image to send feedback.", 409, "ATTACHMENT_LIMIT");
  }
  const now = new Date();
  await tx.storeThread.create({ data: {
    createdAt: now, updatedAt: now, unreadAt: now, notifyByEmail: input.notifyByEmail ?? false,
    userId, projectId, versionCode: ctx.version.versionCode, installedVersion: input.installedVersion || null,
    type: input.type, title: input.title, description: input.description,
    ...(webp && { screenshot: { create: { webp: new Uint8Array(webp) } } }),
  } });
  return queueStoreActivity(tx, {
    ownerId: ctx.link.ownerId, testerId: userId, publisher: false, notifyByEmail: !!input.notifyByEmail, unreadAt: now,
  });
}

export function changeLive(id: string, sessionId: string, input: Action, webp?: Uint8Array) {
  return withLive(id, sessionId, async (tx, ctx) => {
    if (input.action === "create") {
      if (input.versionCode !== ctx.version.versionCode) throw conflict();
      return createThread(tx, ctx, input, webp);
    }
    if (input.action === "read" || input.action === "notifications") {
      const where = { id: input.threadId, ...participant(ctx) };
      if (input.action === "notifications") {
        if (ctx.publisher || !ctx.userId) throw missing();
        if (input.enabled) await checkOptIn(tx, ctx.userId);
      }
      // Do not advance the conversation revision or clear a newer message.
      const updatedAt = new Date(input.updatedAt);
      const result = await tx.storeThread.updateMany({
        where: { ...where, updatedAt, ...(input.action === "read" && { lastAuthor: ctx.publisher ? "TESTER" : "BUILDER" }) },
        data: input.action === "read" ? { updatedAt, unreadAt: null } : { updatedAt, notifyByEmail: input.enabled },
      });
      if (!result.count) throw conflict();
      return false;
    }
    const update = await planThreadChange(tx, ctx, input);
    return update.apply();
  }, input.action !== "read");
}

// The approval screen and execution both validate the same transition. Apply
// only inside this transaction, after checking the reviewed Store binding.
export async function planThreadChange(tx: Prisma.TransactionClient, ctx: LiveContext, input: Exclude<Action, { action: "create" | "read" | "notifications" }>) {
  if ("versionCode" in input && input.versionCode !== ctx.version.versionCode) throw conflict();
  const where = { id: input.threadId, ...participant(ctx) };
  const row = await tx.storeThread.findFirst({
    where, select: { userId: true, notifyByEmail: true, updatedAt: true, status: true, retestVersionCode: true,
      _count: { select: { messages: true } } },
  });
  if (!row) throw missing();
  if (row.updatedAt.toISOString() !== input.updatedAt) throw conflict();
  const { publisher, version } = ctx;
  let status: FeedbackStatus = row.status;
  let retestVersionCode = row.retestVersionCode;
  let body: string;
  switch (input.action) {
    case "reply":
      if (status === "CLOSED" || status === "FIXED") throw conflict();
      if (publisher && status === "NEW") status = "IN_PROGRESS";
      body = input.body;
      break;
    case "retest":
      if (!publisher || status === "CLOSED" || status === "FIXED" || status === "READY_TO_RETEST") throw conflict();
      status = "READY_TO_RETEST";
      retestVersionCode = version.versionCode;
      body = "Requested a retest on Store version " + version.versionName + " (#" + version.versionCode + ").";
      break;
    case "confirm":
    case "still_broken":
      if (publisher || status !== "READY_TO_RETEST" || !retestVersionCode) throw conflict();
      status = input.action === "confirm" ? "FIXED" : "IN_PROGRESS";
      body = (status === "FIXED" ? "Confirmed fixed" : "Still happening") + " on Store build #" + retestVersionCode + ".";
      break;
    case "close":
      if (!publisher || status === "CLOSED" || status === "FIXED") throw conflict();
      status = "CLOSED";
      body = "Closed this conversation without a confirmed fix.";
      break;
    case "reopen":
      if (!publisher || status !== "CLOSED") throw conflict();
      status = "IN_PROGRESS";
      body = "Reopened this conversation.";
      break;
  }
  if (!threadCapacity(row._count.messages)[input.action]) {
    const message = input.action === "reply" ? repliesFull
      : input.action === "retest" ? "Not enough space for another retest and its result. Close this thread instead."
      : "This thread is full. No more entries can be added.";
    throw new AppError(message, 409, fullCode);
  }
  const apply = async () => {
    const updatedAt = new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1));
    const author = publisher ? "BUILDER" : "TESTER";
    const updated = await tx.storeThread.updateMany({
      where: { ...where, updatedAt: row.updatedAt },
      data: { updatedAt, status, retestVersionCode, lastAuthor: author, unreadAt: updatedAt },
    });
    if (!updated.count) throw conflict();
    await tx.storeMessage.create({ data: {
      threadId: input.threadId, author, body, createdAt: updatedAt,
    } });
    return queueStoreActivity(tx, {
      ownerId: ctx.link.ownerId, testerId: row.userId, publisher, notifyByEmail: row.notifyByEmail, unreadAt: updatedAt,
    });
  };
  return { apply };
}
