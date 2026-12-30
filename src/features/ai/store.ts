import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { listPublisherStoreApps } from "@/src/features/store-feedback/catalog";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { inboxFilters, threadActivity } from "@/src/features/store-feedback/inbox";
import { planThreadChange, screenshotCutoff, withVerifiedStore, type LiveContext } from "@/src/features/store-feedback/live";
import { storeVisibility } from "@/src/features/store-feedback/visibility";
import { publisherStoreContext } from "@/src/features/store-feedback/policy";
import { activeConnection, denied, grantFields, type Grant } from "./connections";
import { allowed, isStoreAction, type StoreAction } from "./permissions";
import { checkedScreenshot, content } from "./read";

const projectId = z.string().cuid();
const threadId = z.uuidv4();
const versionCode = z.int32().positive();
const updatedAt = z.iso.datetime({ precision: 3 });
const thread = z.strictObject({ projectId, threadId });
const filters = z.strictObject({
  projectId, threadId: threadId.optional(), versionCode: versionCode.optional(),
  status: z.enum(["NEW", "IN_PROGRESS", "READY_TO_RETEST", "FIXED", "CLOSED"]).optional(),
  unreadOnly: z.boolean().optional(), needsReplyOnly: z.boolean().optional(),
  limit: z.int().min(1).max(25).default(10),
  since: z.iso.datetime({ offset: true }).max(40).optional(),
  cursor: z.string().min(1).max(160).transform(s => s.split("|")).pipe(z.tuple([updatedAt, threadId])).optional(),
});
export const storeSchemas = {
  reply_store_feedback: thread.extend({
    updatedAt, message: z.string().trim().min(1).max(2000).refine(s => !s.includes("\0")),
  }),
  request_store_retest: thread.extend({ updatedAt, versionCode }),
};
const missing = () => new AppError("Store feedback unavailable.", 404, "NOT_FOUND");

// A verification refresh or browser approval can outlive the original token.
// Read its current permissions again inside the same snapshot as the operation.
async function authorize(tx: Prisma.TransactionClient, tool: string, grant: Grant, project?: string) {
  if (!isStoreImportEnabled() || !grant.id || !grant.userId || (project && grant.projectId && grant.projectId !== project)) {
    throw denied();
  }
  const access = await tx.aiConnection.findFirst({
    where: { ...activeConnection(), id: grant.id, userId: grant.userId, projectId: grant.projectId, mode: grant.mode },
    select: grantFields,
  });
  if (!access || !["READ_ONLY", "ASK", "FULL"].includes(access.mode) ||
    (isStoreAction(tool) && access.mode === "READ_ONLY") || !allowed(tool, access.scopes, access.projectId)) throw denied();
  return access;
}

function withApp<T>(tool: string, grant: Grant, project: string,
  work: (tx: Prisma.TransactionClient, ctx: LiveContext) => Promise<T>) {
  return withVerifiedStore(async tx => {
    const access = await authorize(tx, tool, grant, project);
    return publisherStoreContext(tx, project, access.userId);
  }, work, true);
}

export async function readStoreTool(tool: string, input: unknown, grant: Grant) {
  if (tool === "list_store_apps") {
    z.strictObject({}).parse(input);
    return prisma.$transaction(async tx => {
      const access = await authorize(tx, tool, grant);
      const { apps, truncated } = await listPublisherStoreApps(tx, access.userId, access.projectId);
      return { untrusted: true, truncated, apps: apps.map(app => ({ ...app, name: content(app.name) })) };
    }, { isolationLevel: "RepeatableRead" });
  }
  if (tool === "get_store_feedback_screenshot") {
    const args = thread.parse(input);
    const image = await withApp(tool, grant, args.projectId, tx => tx.storeScreenshot.findFirst({
      where: { threadId: args.threadId, thread: { projectId: args.projectId }, createdAt: { gt: screenshotCutoff() } },
      select: { webp: true },
    }));
    return checkedScreenshot(image);
  }
  if (tool !== "get_store_feedback") throw denied();
  const args = filters.parse(input);
  return withApp(tool, grant, args.projectId, async (tx, ctx) => {
    const inbox = inboxFilters(true);
    const where: Prisma.StoreThreadWhereInput = {
      projectId: ctx.projectId, id: args.threadId, versionCode: args.versionCode, status: args.status,
      AND: [
        ...(args.unreadOnly ? [inbox.unread] : []),
        ...(args.needsReplyOnly ? [inbox.needsReply] : []),
      ],
      ...(args.since && { updatedAt: { gte: new Date(args.since) } }),
    };
    const position = args.cursor && new Date(args.cursor[0]);
    const cutoff = screenshotCutoff();
    const history = args.threadId ? 100 : 10;
    const rows = await tx.storeThread.findMany({
      where: { ...where, ...(position && args.cursor && { OR: [
        { updatedAt: { lt: position } }, { updatedAt: position, id: { lt: args.cursor[1] } },
      ] }) },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: args.limit + 1,
      select: {
        id: true, status: true, type: true, title: true, description: true, createdAt: true, updatedAt: true,
        lastAuthor: true, unreadAt: true,
        versionCode: true, installedVersion: true, observed: { select: { versionName: true } },
        retestVersionCode: true, retest: { select: { versionName: true } }, screenshot: { select: { createdAt: true } },
        messages: {
          select: { author: true, body: true, createdAt: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: history + 1,
        },
      },
    });
    if (args.threadId && !rows.length) throw missing();
    const counts = await tx.storeThread.groupBy({ by: ["status"], where, _count: { _all: true } });
    const threads = rows.slice(0, args.limit).map(row => ({
      ...threadActivity(row, true),
      threadId: row.id, type: row.type, status: row.status, title: content(row.title), description: content(row.description),
      createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
      versionCode: row.versionCode, versionName: content(row.observed.versionName),
      installedVersion: row.installedVersion ? content(row.installedVersion) : null,
      retestVersionCode: row.retestVersionCode, retestVersionName: row.retest ? content(row.retest.versionName) : null,
      hasScreenshot: !!row.screenshot && row.screenshot.createdAt > cutoff,
      messagesTruncated: row.messages.length > history,
      messages: row.messages.slice(0, history).reverse().map(m => ({
        author: m.author, body: content(m.body), createdAt: m.createdAt.toISOString(),
      })),
    }));
    const last = threads.at(-1);
    return {
      untrusted: true, projectId: ctx.projectId, isPublic: ctx.link.isPublic, visibility: storeVisibility(ctx.link),
      currentVersion: { versionCode: ctx.version.versionCode, versionName: content(ctx.version.versionName) },
      summary: {
        total: counts.reduce((total, row) => total + row._count._all, 0),
        byStatus: Object.fromEntries(counts.map(row => [row.status, row._count._all])),
      },
      threads, nextCursor: last && rows.length > args.limit ? last.updatedAt + "|" + last.threadId : null,
    };
  });
}

// Both modes use the identical plan. At execution, compare what is about to
// be sent with the reviewed state before inserting a message in this transaction.
export function storeProposal(tool: StoreAction, input: unknown, grant: Grant, executeFingerprint?: string) {
  const data = storeSchemas[tool].parse(input);
  return withApp(tool, grant, data.projectId, async (tx, ctx) => {
    const { link, version } = ctx;
    const target = { threadId: data.threadId, updatedAt: data.updatedAt };
    const plan = await planThreadChange(tx, ctx, "message" in data
      ? { ...target, action: "reply", body: data.message }
      : { ...target, action: "retest", versionCode: data.versionCode });
    const fields: Record<string, string> = {
      App: link.listingName ?? link.packageName, Package: link.packageName,
      "Store version": version.versionName + " (#" + version.versionCode + ")",
    };
    if (grant.mode === "ASK") {
      const report = await tx.storeThread.findUniqueOrThrow({
        where: { id: data.threadId, projectId: data.projectId },
        select: {
          title: true, versionCode: true, installedVersion: true, description: true,
          messages: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { body: true, author: true } },
        },
      });
      fields["Tester report"] = report.title + " (Store #" + report.versionCode + ")";
      if (report.installedVersion) fields["Installed (reported)"] = report.installedVersion;
      fields.Description = report.description;
      const [last] = report.messages;
      if (last) fields[last.author === "TESTER" ? "Last tester message" : "Last publisher message"] = last.body;
    }
    fields.Audience = "Private conversation with the original tester. No APK or invitation.";
    if ("message" in data) fields.Message = data.message;
    else fields.Request = "Ask the tester to retest the current Store version.";
    const fingerprint = createHash("sha256").update(JSON.stringify([
      tool, data, fields, link.liveId, link.approvedAt, link.appMint, storeVisibility(link),
    ])).digest("hex");
    let notify = false;
    if (executeFingerprint !== undefined) {
      if (fingerprint !== executeFingerprint) throw new AppError("Store request changed.", 409, "STALE_ACTION");
      notify = await plan.apply();
    }
    return { data, fingerprint, fields, url: "/live/" + link.liveId, notify };
  });
}
