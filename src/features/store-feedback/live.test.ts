import { randomUUID } from "node:crypto";
import type { FeedbackStatus, Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { storeProposal } from "@/src/features/ai/store";
import { getLivePage, planThreadChange, type LiveContext } from "./live";

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(), context: vi.fn(), notify: vi.fn(),
  aiConnection: { findFirst: vi.fn() },
  storeThread: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  storeMessage: { create: vi.fn() },
  user: { findUnique: vi.fn() },
}));
vi.mock("@/src/lib/db", () => ({ prisma: { $transaction: mocks.transaction } }));
vi.mock("server-only", () => ({}));
vi.mock("@/src/features/ai/read", () => ({}));
vi.mock("@/src/features/ai/connections", () => ({
  activeConnection: () => ({}), grantFields: { id: true }, denied: () => new Error("Denied"),
}));
vi.mock("./catalog", () => ({}));
vi.mock("@/src/features/notifications/enqueue", () => ({ queueStoreActivity: mocks.notify }));
vi.mock("./enabled", () => ({ isStoreImportEnabled: () => true }));
vi.mock("./links", () => ({ refreshStoreLink: vi.fn() }));
vi.mock("./policy", () => ({ storeContext: mocks.context, publisherStoreContext: mocks.context }));

const tx = mocks as unknown as Prisma.TransactionClient;
const threadId = randomUUID();
const updatedAt = new Date("2026-03-19T13:22:00Z");
const target = { threadId, updatedAt: updatedAt.toISOString() };
const ctx = {
  projectId: "app", userId: "owner", publisher: true, stale: false,
  link: { ownerId: "owner", project: { slug: "example" } },
  version: { versionCode: 8, versionName: "1.2" },
} as LiveContext;
const tester = { ...ctx, userId: "tester", publisher: false };
const reply = { ...target, action: "reply", body: "Thanks" } as const;
const retest = { ...target, action: "retest", versionCode: 8 } as const;
function row(messages: number, status: FeedbackStatus = "IN_PROGRESS") {
  mocks.storeThread.findFirst.mockResolvedValue({
    updatedAt, userId: "tester", status, notifyByEmail: true,
    retestVersionCode: status === "READY_TO_RETEST" ? 7 : null, _count: { messages },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.storeThread.updateMany.mockResolvedValue({ count: 1 });
  mocks.transaction.mockImplementation(work => work(tx));
});

describe("Store thread capacity shared by web and MCP proposals", () => {
  it("applies the same quota to MCP proposals and rechecks it on execution", async () => {
    const projectId = "c123456789012345678901234";
    const grant = { id: "connection", mode: "FULL", userId: "owner", projectId,
      scopes: ["feedback", "store", "replies"], expiresAt: new Date(Date.now() + 60_000) };
    mocks.aiConnection.findFirst.mockResolvedValue(grant);
    mocks.context.mockResolvedValue({ ...ctx, projectId });
    const args = { ...target, projectId, versionCode: 8 };
    row(100);
    await expect(storeProposal("reply_store_feedback", { ...target, projectId, message: "Thanks" }, grant))
      .rejects.toMatchObject({ code: "LIVE_THREAD_FULL", status: 409 });
    const plan = await storeProposal("request_store_retest", args, grant);
    expect(mocks.storeMessage.create).not.toHaveBeenCalled();
    await storeProposal("request_store_retest", args, grant, plan.fingerprint);
    expect(mocks.storeThread.updateMany.mock.calls[0][0].where).toEqual({ projectId, id: threadId, updatedAt });
    row(102);
    await expect(storeProposal("request_store_retest", args, grant, plan.fingerprint))
      .rejects.toMatchObject({ code: "LIVE_THREAD_FULL" });
    expect(mocks.storeMessage.create).toHaveBeenCalledTimes(1);
  });

  it("allows the last reply, then rejects further replies before approval or writing", async () => {
    row(99);
    const plan = await planThreadChange(tx, ctx, reply);
    expect(mocks.storeThread.updateMany).not.toHaveBeenCalled();
    await plan.apply();
    row(100);
    for (const actor of [tester, ctx]) {
      await expect(planThreadChange(tx, actor, reply)).rejects.toMatchObject({
        status: 409, code: "LIVE_THREAD_FULL", message: expect.stringContaining("100"),
      });
    }
    expect(mocks.storeMessage.create).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledTimes(1);
  });

  it.each([
    [100, "CLOSED", "reopen", "IN_PROGRESS"],
    [100, "NEW", "close", "CLOSED"],
    [100, "IN_PROGRESS", "retest", "READY_TO_RETEST"],
    [101, "IN_PROGRESS", "retest", "READY_TO_RETEST"],
    [102, "READY_TO_RETEST", "confirm", "FIXED"],
    [102, "READY_TO_RETEST", "still_broken", "IN_PROGRESS"],
    [103, "IN_PROGRESS", "close", "CLOSED"],
  ] as const)("records %s + %s / %s within the reserve", async (count, status, action, next) => {
    row(count, status);
    const publisher = action !== "confirm" && action !== "still_broken";
    const plan = await planThreadChange(tx, publisher ? ctx : tester, action === "retest" ? retest : { ...target, action });
    await plan.apply();
    const author = publisher ? "BUILDER" : "TESTER";
    expect(mocks.storeThread.updateMany).toHaveBeenCalledWith({
      where: { id: threadId, projectId: "app", updatedAt, ...(!publisher && { userId: "tester" }) },
      data: expect.objectContaining({ status: next, lastAuthor: author, unreadAt: expect.any(Date) }),
    });
    expect(mocks.storeMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ threadId, author, body: publisher ? expect.any(String) : expect.stringContaining("#7") }),
    });
    expect(mocks.notify).toHaveBeenCalledWith(tx, expect.objectContaining({ ownerId: "owner", testerId: "tester", publisher }));
  });

  it("reserves the result and final close, and cannot cycle indefinitely", async () => {
    row(101, "CLOSED");
    await expect(planThreadChange(tx, ctx, { ...target, action: "reopen" })).rejects.toMatchObject({ code: "LIVE_THREAD_FULL" });
    row(102);
    await expect(planThreadChange(tx, ctx, retest)).rejects.toMatchObject({ code: "LIVE_THREAD_FULL" });
    row(104);
    await expect(planThreadChange(tx, ctx, { ...target, action: "close" })).rejects.toMatchObject({ code: "LIVE_THREAD_FULL" });
    expect(mocks.storeThread.updateMany).not.toHaveBeenCalled();
    expect(mocks.storeMessage.create).not.toHaveBeenCalled();
  });

  it("checks access, role and revision before disclosing capacity and guards the final write", async () => {
    mocks.storeThread.findFirst.mockResolvedValue(null);
    await expect(planThreadChange(tx, tester, reply)).rejects.toMatchObject({ status: 404 });
    expect(mocks.storeThread.findFirst.mock.calls[0][0].where).toEqual({ id: threadId, projectId: "app", userId: "tester" });
    row(100);
    await expect(planThreadChange(tx, tester, retest)).rejects.toMatchObject({ code: "LIVE_CONFLICT" });
    await expect(planThreadChange(tx, ctx, { ...reply, updatedAt: "old" })).rejects.toMatchObject({ code: "LIVE_CONFLICT" });
    const plan = await planThreadChange(tx, ctx, retest);
    mocks.storeThread.updateMany.mockResolvedValue({ count: 0 });
    await expect(plan.apply()).rejects.toMatchObject({ code: "LIVE_CONFLICT" });
    expect(mocks.storeMessage.create).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
  });
});

describe("Filtered Store inbox", () => {
  const liveId = randomUUID();
  const report = {
    id: threadId, title: "Kept open", createdAt: updatedAt, updatedAt, status: "IN_PROGRESS",
    observed: { versionName: "1.1" }, messages: [], unreadAt: null, lastAuthor: "TESTER", notifyByEmail: true,
  };

  it("keeps a tester's updated thread outside a filter without shifting older results", async () => {
    const before = randomUUID();
    const rows = Array.from({ length: 11 }, () => ({ ...report, id: randomUUID(), lastAuthor: "BUILDER" }));
    mocks.context.mockResolvedValue(tester);
    mocks.storeThread.findMany.mockResolvedValue(rows);
    mocks.storeThread.findFirst.mockResolvedValueOnce({ id: before, updatedAt }).mockResolvedValueOnce(report);
    const page = await getLivePage(liveId, "session", before, undefined, "needsReply", threadId);
    expect(page).toMatchObject({ focusedId: threadId, before, nextCursor: rows[9].id, inbox: "needsReply" });
    expect(page.threads.map(t => t.id)).toEqual([threadId, ...rows.slice(0, 10).map(r => r.id)]);
    const scope = { projectId: "app", userId: "tester" };
    expect(mocks.storeThread.findFirst.mock.calls.map(([args]) => args.where))
      .toEqual([{ ...scope, id: before }, { ...scope, id: threadId }]);
    expect(mocks.storeThread.findMany.mock.calls[0][0]).toMatchObject({
      where: { ...scope, AND: { OR: expect.any(Array) }, OR: expect.any(Array) },
      select: { messages: { take: 104 } },
    });
  });

  it("keeps filtered matches unique and never exposes tester settings to a publisher", async () => {
    mocks.context.mockResolvedValue(ctx);
    mocks.storeThread.findMany.mockResolvedValue([{ ...report, id: randomUUID() }, report]);
    const page = await getLivePage(liveId, "session", undefined, undefined, "unread", threadId);
    expect(page.threads).toHaveLength(2);
    expect(page.threads[0].id).toBe(threadId);
    expect(page.threads[0]).not.toHaveProperty("notifyByEmail");
    expect(mocks.storeThread.findFirst).not.toHaveBeenCalled();
    expect(mocks.storeThread.findMany.mock.calls[0][0].where)
      .toEqual({ projectId: "app", AND: { lastAuthor: "TESTER", unreadAt: { not: null } } });
  });

  it("ignores inaccessible and invalid pins and scopes retests to this tester", async () => {
    mocks.context.mockResolvedValue(tester);
    mocks.storeThread.findMany.mockResolvedValue([]);
    mocks.storeThread.findFirst.mockResolvedValue(null);
    for (const focus of [threadId, "bad-id"]) {
      const page = await getLivePage(liveId, "session", undefined, undefined, "retests", focus);
      expect(page.focusedId).toBeUndefined();
      expect(page.threads).toEqual([]);
    }
    expect(mocks.storeThread.findFirst).toHaveBeenCalledTimes(1);
    expect(mocks.storeThread.findFirst.mock.calls[0][0].where).toEqual({ projectId: "app", userId: "tester", id: threadId });
    expect(mocks.storeThread.findMany.mock.calls[0][0].where)
      .toEqual({ projectId: "app", userId: "tester", AND: { status: "READY_TO_RETEST" } });
  });

  it("never looks up a pinned conversation for a visitor", async () => {
    mocks.context.mockResolvedValue({ ...tester, userId: null });
    const page = await getLivePage(liveId, null, undefined, undefined, "unread", threadId);
    expect(page.threads).toEqual([]);
    expect(page.focusedId).toBeUndefined();
    expect(mocks.storeThread.findFirst).not.toHaveBeenCalled();
    expect(mocks.storeThread.findMany).not.toHaveBeenCalled();
  });
});
