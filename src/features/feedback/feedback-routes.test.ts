import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as submit } from "@/app/api/feedback/route";
import { PATCH as update } from "@/app/api/feedback/[id]/route";
import { POST as read } from "@/app/api/feedback/[id]/read/route";
import { POST as builderRead } from "@/app/api/feedback/[id]/builder-read/route";
import { POST as message } from "@/app/api/feedback/[id]/messages/route";
import { POST as retest } from "@/app/api/feedback/[id]/retest/route";
import { PATCH as disable } from "@/app/api/feedback/[id]/notifications/route";
import { AppError } from "@/src/lib/errors";
import { hasUnreadReply, statusLabels } from "./feedback";

const mocks = vi.hoisted(() => ({
  session: vi.fn(), builder: vi.fn(), release: vi.fn(), rate: vi.fn(), device: vi.fn(),
  preferences: vi.fn(), jobs: vi.fn(), schedule: vi.fn(),
  create: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), target: vi.fn(), result: vi.fn(), send: vi.fn(), append: vi.fn(),
}));
vi.mock("@/src/lib/email", () => ({ sendTransactionalEmail: mocks.send }));
vi.mock("@/src/features/notifications/queue", () => ({ scheduleNotifications: mocks.schedule }));
vi.mock("@/src/lib/env", () => ({ getServerEnv: () => ({ BETTER_AUTH_URL: "https://hub.example.test" }) }));
vi.mock("@/src/lib/auth", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("@/src/lib/session", () => ({ requireBuilderApiSession: mocks.builder }));
vi.mock("@/src/lib/rate-limit", () => ({ consumeRateLimit: mocks.rate, RATE_LIMITS: { feedback: {} } }));
vi.mock("@/src/features/projects/queries", () => ({ getTesterRelease: mocks.release }));
vi.mock("@/src/lib/db", () => ({
  prisma: {
    feedbackReport: { create: mocks.create, findFirst: mocks.findFirst, updateMany: mocks.updateMany },
    deviceProfile: { findFirst: mocks.device },
    release: { findFirst: mocks.target },
    $transaction: (work: (tx: object) => Promise<void>) => work({
      feedbackReport: { create: mocks.create, updateMany: mocks.updateMany }, feedbackRetest: { create: mocks.result }, feedbackMessage: { create: mocks.append },
      builderProfile: { findUnique: mocks.preferences }, notificationJob: { createMany: mocks.jobs },
    }),
  },
}));

const releaseId = "cl12345678901234567890123";
const id = "cf12345678901234567890123";
const context = { params: Promise.resolve({ id }) };
const updatedAt = "2026-10-12T10:20:30.000Z";
const report = { releaseId, description: "Nice!" };
const edit = { updatedAt, status: "IN_PROGRESS" };
const targetReleaseId = "ct12345678901234567890123";
const ready = { updatedAt, status: "READY_TO_RETEST", targetReleaseId, targetVersionCode: 42 };
const stored = {
  releaseId, userId: "guest", updatedAt: new Date(updatedAt), builderReply: null, repliedAt: null, replyReadAt: null, messages: [],
  release: { projectId: "app" }, status: "NEW", notifyByEmail: false, targetReleaseId: null,
};
const access = {
  decision: { canViewMetadata: true, canSubmitFeedback: true }, release: { projectId: "app", project: { ownerId: "owner" } },
  user: { emailVerified: true, email: "tester@example.test", isAnonymous: false },
};
function request(body: unknown, method = "POST") {
  return new Request("https://example.test/api/feedback", {
    method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "guest", isAnonymous: true } });
  mocks.builder.mockResolvedValue({ user: { id: "owner" } });
  mocks.release.mockResolvedValue(access);
  mocks.target.mockResolvedValue({ id: targetReleaseId, versionName: "2.0" });
  mocks.create.mockResolvedValue({ id });
  mocks.preferences.mockResolvedValue({ status: "ACTIVE", feedbackEmails: false });
  mocks.findFirst.mockResolvedValue(stored);
  mocks.updateMany.mockResolvedValue({ count: 1 });
});

describe("feedback submission", () => {
  it("only queues the actual publisher's opted-in alert, separately from tester consent", async () => {
    expect((await submit(request(report))).status).toBe(200);
    expect(mocks.jobs).not.toHaveBeenCalled();
    expect(mocks.schedule).not.toHaveBeenCalled();
    mocks.preferences.mockResolvedValue({ status: "ACTIVE", feedbackEmails: true });
    expect((await submit(request({ ...report, ownerId: "other", notifyByEmail: false }))).status).toBe(200);
    expect(mocks.jobs).toHaveBeenCalledWith({
      data: [expect.objectContaining({ kind: "FEEDBACK", subjectId: "owner" })], skipDuplicates: true,
    });
    expect(mocks.schedule).toHaveBeenCalledOnce();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("preserves old payloads and binds device and author to the session", async () => {
    const deviceProfileId = "cd12345678901234567890123";
    mocks.device.mockResolvedValue({ id: deviceProfileId });
    const response = await submit(request({
      releaseId, title: "No sound", description: "Audio is missing", severity: "HIGH", deviceProfileId,
      userId: "other", status: "CLOSED", builderReply: "spoof",
    }));
    expect(await response.json()).toEqual({ id });
    expect(mocks.device).toHaveBeenCalledWith({ where: { id: deviceProfileId, userId: "guest" } });
    expect(mocks.create.mock.calls[0][0].data).toEqual({
      releaseId, title: "No sound", description: "Audio is missing", type: "GENERAL", severity: "HIGH",
      deviceProfileId, userId: "guest", notifyByEmail: false, deviceContextJson: undefined,
    });
  });

  it.each(["GENERAL", "IDEA", "BUG", "INSTALLATION"])("accepts a short %s message without extra fields", async (type) => {
    expect((await submit(request({ ...report, type }))).status).toBe(200);
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({ type, severity: "NONE", title: expect.any(String) });
  });

  it.each(["GENERAL", "IDEA"])("ignores stale issue fields on %s and records feeling", async (type) => {
    await submit(request({ ...report, type, title: "Stale", severity: "HIGH", sentiment: "POSITIVE" }));
    const data = mocks.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ severity: "NONE", sentiment: "POSITIVE" });
    expect(data.title).not.toBe("Stale");
  });

  it.each(["BUG", "INSTALLATION"])("retains issue details for %s", async (type) => {
    await submit(request({ ...report, type, title: "  Crash  ", severity: "CRITICAL" }));
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({ type, title: "Crash", severity: "CRITICAL" });
  });

  it.each([{ description: "   " }, { description: "a".repeat(5001) }, { type: "OTHER" }, { sentiment: "BAD" }])(
    "rejects invalid input", async (invalid) => {
      expect((await submit(request({ ...report, ...invalid }))).status).toBe(400);
      expect(mocks.create).not.toHaveBeenCalled();
    },
  );

  it("denies foreign devices, revoked access and missing sessions", async () => {
    mocks.device.mockResolvedValueOnce(null);
    expect((await submit(request({ ...report, deviceProfileId: id }))).status).toBe(404);
    mocks.release.mockResolvedValueOnce({ decision: { canSubmitFeedback: false } });
    expect((await submit(request(report))).status).toBe(403);
    mocks.session.mockResolvedValueOnce(null);
    expect((await submit(request(report))).status).toBe(401);
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe("builder updates and tester notifications", () => {
  it("scopes writes to the live project owner and marks an edited reply unread", async () => {
    mocks.findFirst.mockResolvedValueOnce({ ...stored, builderReply: "Looking into it", repliedAt: new Date(updatedAt) });
    const response = await update(request({
      ...ready, builderReply: " Try again ",
    }, "PATCH"), context);
    expect(response.status).toBe(200);
    const scope = { id, release: { deletedAt: null, project: { ownerId: "owner", deletedAt: null } } };
    expect(mocks.findFirst.mock.calls[0][0].where).toEqual(scope);
    expect(mocks.target.mock.calls[0][0].where).toEqual({
      id: targetReleaseId, versionCode: 42, projectId: "app", status: "PUBLISHED",
      deletedAt: null, project: { ownerId: "owner", deletedAt: null },
    });
    const { where, data } = mocks.updateMany.mock.calls[0][0];
    expect(where).toMatchObject({ ...scope, updatedAt: new Date(updatedAt) });
    expect(where.release.project.releases.some).toMatchObject({ id: targetReleaseId, versionCode: 42, status: "PUBLISHED" });
    expect(data).toEqual({
      targetReleaseId, updatedAt: expect.any(Date),
      builderReply: "Try again", status: "READY_TO_RETEST", targetVersion: "2.0", repliedAt: expect.any(Date), replyReadAt: null,
    });
    expect(hasUnreadReply(data)).toBe(true);

    const receipt = await read(request({ repliedAt: data.repliedAt }), context);
    expect(receipt.status).toBe(200);
    expect(mocks.release).toHaveBeenCalledWith(releaseId, "guest");
    const write = mocks.updateMany.mock.calls[1][0];
    expect(write.where).toEqual({ id, userId: "guest", repliedAt: data.repliedAt, updatedAt: new Date(updatedAt),
      OR: [{ replyReadAt: null }, { replyReadAt: { lt: data.repliedAt } }] });
    expect(hasUnreadReply({ ...data, ...write.data })).toBe(false);
  });

  it.each(Object.keys(statusLabels))("saves %s without renotifying for unchanged text", async (status) => {
    mocks.findFirst.mockResolvedValueOnce({ ...stored, status, targetReleaseId, builderReply: "Thanks!", notifyByEmail: true });
    expect((await update(request({ ...ready, status, builderReply: "Thanks!" }, "PATCH"), context)).status).toBe(200);
    expect(mocks.updateMany.mock.calls[0][0].data).toEqual({ status, targetReleaseId, targetVersion: "2.0", updatedAt: expect.any(Date) });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("keeps an existing reply on status-only updates", async () => {
    await update(request(edit, "PATCH"), context);
    expect(mocks.updateMany.mock.calls[0][0].data).toEqual({ status: edit.status, updatedAt: expect.any(Date) });
  });

  it.each([{ status: "DONE" }, { builderReply: " " }, { targetVersion: "2.0" }, { userId: "other" },
    { status: "READY_TO_RETEST" }, { targetReleaseId }, { targetVersionCode: 42 }])(
    "rejects malformed or forged changes", async (invalid) => {
      expect((await update(request({ ...edit, ...invalid }, "PATCH"), context)).status).toBe(400);
      expect(mocks.updateMany).not.toHaveBeenCalled();
    },
  );

  it("denies non-builders, missing records and readers without current access", async () => {
    mocks.builder.mockRejectedValueOnce(new AppError("Suspended", 403));
    expect((await update(request(edit, "PATCH"), context)).status).toBe(403);
    mocks.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    expect((await update(request(edit, "PATCH"), context)).status).toBe(404);
    expect((await read(request({ repliedAt: updatedAt }), context)).status).toBe(404);
    mocks.release.mockResolvedValueOnce({ decision: { canViewMetadata: false } });
    expect((await read(request({ repliedAt: updatedAt }), context)).status).toBe(404);
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("rejects stale edits and receipts instead of overwriting newer replies", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });
    expect((await update(request(edit, "PATCH"), context)).status).toBe(409);
    expect((await read(request({ repliedAt: updatedAt }), context)).status).toBe(409);
  });

  it("rejects an unpublished, mismatched or foreign target", async () => {
    mocks.target.mockResolvedValue(null);
    expect((await update(request(ready, "PATCH"), context)).status).toBe(409);
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });
});

describe("retest notifications and standalone replies", () => {
  const pending = { ...stored, status: ready.status, targetReleaseId, retestInviteOffered: true, notifyByEmail: true };
  const reply = { updatedAt, status: ready.status, builderReply: "More details?", appendReply: true };

  it.each([null, targetReleaseId])("sends a reply without resolving or replacing the existing target %s", async target => {
    mocks.findFirst.mockResolvedValue({ ...pending, targetReleaseId: target });
    mocks.target.mockResolvedValue(null);
    expect((await update(request(reply, "PATCH"), context)).status).toBe(200);
    expect(mocks.target).not.toHaveBeenCalled();
    expect(mocks.release.mock.calls).toEqual([[releaseId, "guest"], [releaseId, "guest"]]);
    const { where, data } = mocks.updateMany.mock.calls[0][0];
    expect(where).toMatchObject({ id, userId: "guest", updatedAt: stored.updatedAt,
      release: { project: { ownerId: "owner", deletedAt: null } } });
    expect(data).toEqual({ updatedAt: expect.any(Date), builderReply: reply.builderReply,
      repliedAt: expect.any(Date), replyReadAt: null });
    expect(mocks.append).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ subject: "The developer replied to your feedback" }));
  });

  it("treats a new legacy reply with the same target as text only and keeps the existing offer", async () => {
    mocks.findFirst.mockResolvedValueOnce({ ...pending, notifyByEmail: false });
    const response = await update(request({ ...ready, builderReply: "More details?" }, "PATCH"), context);
    expect(response.status).toBe(200);
    expect(mocks.release.mock.calls).toEqual([[releaseId, "guest"]]);
    expect(mocks.target).not.toHaveBeenCalled();
    expect(mocks.updateMany.mock.calls[0][0].data).not.toHaveProperty("retestInviteOffered");
    expect(mocks.append).toHaveBeenCalledTimes(1);
  });

  it("does not bypass original access, stale revisions, or validation of a replacement target", async () => {
    mocks.findFirst.mockResolvedValue(pending);
    mocks.release.mockResolvedValueOnce({ decision: { canViewMetadata: false } });
    expect((await update(request(reply, "PATCH"), context)).status).toBe(409);
    expect((await update(request({ ...reply, updatedAt: "2020-01-01T00:00:00Z" }, "PATCH"), context)).status).toBe(409);
    mocks.target.mockResolvedValue(null);
    expect((await update(request({ ...reply, targetReleaseId: releaseId, targetVersionCode: 1 }, "PATCH"), context)).status).toBe(409);
    mocks.updateMany.mockResolvedValue({ count: 0 });
    expect((await update(request(reply, "PATCH"), context)).status).toBe(409);
    expect(mocks.updateMany).toHaveBeenCalledTimes(1);
    expect(mocks.append).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it.each([
    ["CLOSED", false, false], ["FIXED", true, false], ["IN_PROGRESS", true, true],
  ] as const)("cancels the request on %s and restores only a genuinely unread reply", async (status, hasText, unread) => {
    const messageAt = new Date("2026-01-01");
    const previous = { ...stored, builderReply: hasText ? "Sent earlier" : null,
      messages: hasText ? [{ createdAt: messageAt }] : [], repliedAt: hasText ? messageAt : null,
      replyReadAt: hasText && !unread ? new Date("2026-01-02") : null };
    mocks.findFirst.mockResolvedValueOnce(previous);
    expect((await update(request(ready, "PATCH"), context)).status).toBe(200);
    const requested = { ...previous, ...mocks.updateMany.mock.calls[0][0].data };
    expect(hasUnreadReply(requested)).toBe(true);
    expect(requested.replyReadAt).toEqual(previous.replyReadAt);
    mocks.findFirst.mockResolvedValueOnce(requested);
    expect((await update(request({ updatedAt: requested.updatedAt, status }, "PATCH"), context)).status).toBe(200);
    const cancelled = { ...requested, ...mocks.updateMany.mock.calls[1][0].data };
    expect(hasUnreadReply(cancelled)).toBe(unread);
    expect(cancelled.repliedAt).toEqual(previous.repliedAt);
    expect(mocks.append).not.toHaveBeenCalled();
  });

  it("keeps a closing reply unread even when the retest request was already read", async () => {
    mocks.findFirst.mockResolvedValueOnce({ ...pending, notifyByEmail: false, repliedAt: stored.updatedAt,
      replyReadAt: stored.updatedAt });
    expect((await update(request({ ...reply, status: "CLOSED" }, "PATCH"), context)).status).toBe(200);
    const { data } = mocks.updateMany.mock.calls[0][0];
    expect(data).toMatchObject({ status: "CLOSED", retestInviteOffered: false, replyReadAt: null, repliedAt: data.updatedAt });
    expect(mocks.append.mock.calls[0][0].data.createdAt).toEqual(data.repliedAt);
    expect(hasUnreadReply(data)).toBe(true);
  });

  it("acknowledges a request newer than the last read message on a tester response", async () => {
    mocks.findFirst.mockResolvedValueOnce({ ...pending, repliedAt: stored.updatedAt, replyReadAt: new Date("2026-01-02") });
    expect((await message(request({ updatedAt, body: "Checking now" }), context)).status).toBe(200);
    const { data } = mocks.updateMany.mock.calls[0][0];
    expect(data.replyReadAt).toEqual(data.testerRepliedAt);
    expect(hasUnreadReply({ repliedAt: stored.updatedAt, replyReadAt: data.replyReadAt })).toBe(false);
  });

  it("does not echo legacy text or acknowledge a tester message on a status change", async () => {
    mocks.findFirst.mockResolvedValueOnce({ ...stored, builderReply: "Old text", testerRepliedAt: stored.updatedAt });
    await update(request({ ...edit, builderReply: "Old text" }, "PATCH"), context);
    expect(mocks.append).not.toHaveBeenCalled();
    expect(mocks.updateMany.mock.calls[0][0].data).toEqual({ status: edit.status, updatedAt: expect.any(Date) });
  });
});

describe("retest results", () => {
  const pending = { ...stored, status: ready.status, targetReleaseId, repliedAt: stored.updatedAt, replyReadAt: null };
  const answer = { updatedAt, releaseId: targetReleaseId, fixed: true };
  beforeEach(() => { mocks.findFirst.mockResolvedValue(pending); });

  it.each([[true, "FIXED"], [false, "IN_PROGRESS"]] as const)("claims the pending request for fixed=%s", async (fixed, status) => {
    const response = await retest(request({ ...answer, fixed }), context);
    expect(await response.json()).toEqual({ id, status });
    expect(mocks.preferences).toHaveBeenCalledOnce();
    expect(mocks.findFirst.mock.calls[0][0].where).toEqual({ id, userId: "guest" });
    expect(mocks.release.mock.calls).toEqual([[releaseId, "guest"], [targetReleaseId, "guest"]]);
    expect(mocks.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id, userId: "guest", releaseId, status: ready.status, targetReleaseId, updatedAt: stored.updatedAt,
        targetRelease: { projectId: "app", deletedAt: null, status: "PUBLISHED" } },
      data: { status, replyReadAt: expect.any(Date) },
    });
    const { data } = mocks.updateMany.mock.calls[0][0];
    expect(data).toMatchObject({ testerRepliedAt: data.updatedAt, builderReadAt: null, retestInviteOffered: false });
    expect(data.testerRepliedAt.getTime()).toBeGreaterThan(stored.updatedAt.getTime());
    expect(mocks.result).toHaveBeenCalledWith({ data: { reportId: id, releaseId: targetReleaseId, fixed, createdAt: data.testerRepliedAt } });
  });

  it("rejects stale, duplicate, forged and legacy retests without appending", async () => {
    mocks.findFirst.mockResolvedValueOnce({ ...pending, status: "FIXED" })
      .mockResolvedValueOnce({ ...pending, targetReleaseId: null, targetVersion: "2.0" });
    for (const body of [answer, answer, { ...answer, releaseId }, { ...answer, updatedAt: "2020-01-01T00:00:00Z" }]) {
      expect((await retest(request(body), context)).status).toBe(409);
    }
    expect((await retest(request({ ...answer, fixed: "false" }), context)).status).toBe(400);
    expect(mocks.updateMany).not.toHaveBeenCalled();
    mocks.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await retest(request(answer), context)).status).toBe(409);
    expect(mocks.result).not.toHaveBeenCalled();
  });

  it("requires the author, an accessible original and feedback permission on the same app", async () => {
    mocks.session.mockResolvedValueOnce(null);
    expect((await retest(request(answer), context)).status).toBe(401);
    mocks.findFirst.mockResolvedValueOnce(null);
    expect((await retest(request(answer), context)).status).toBe(404);
    mocks.release.mockResolvedValueOnce(null);
    expect((await retest(request(answer), context)).status).toBe(404);
    for (const target of [null, { decision: { canSubmitFeedback: false } }, { ...access, release: { projectId: "other" } }]) {
      mocks.release.mockResolvedValueOnce(access).mockResolvedValueOnce(target);
      expect((await retest(request(answer), context)).status).toBe(403);
    }
    expect(mocks.updateMany).not.toHaveBeenCalled();
    expect(mocks.result).not.toHaveBeenCalled();
  });
});

describe("private conversations", () => {
  const body = { updatedAt, body: " Works on my Seeker now! " };

  it("appends an intentionally repeated reply without duplicating text on legacy status edits", async () => {
    const reply = { ...edit, builderReply: "Thanks!" };
    mocks.findFirst.mockResolvedValue({ ...stored, builderReply: reply.builderReply });
    await update(request(reply, "PATCH"), context);
    expect(mocks.append).not.toHaveBeenCalled();
    await update(request({ ...reply, appendReply: true }, "PATCH"), context);
    expect(mocks.append).toHaveBeenCalledTimes(1);
  });

  it("appends both roles, scoped to the report revision and the session", async () => {
    mocks.findFirst.mockResolvedValueOnce({ ...stored, repliedAt: stored.updatedAt });
    expect((await message(request(body), context)).status).toBe(200);
    expect(mocks.preferences).toHaveBeenCalledOnce();
    expect(mocks.findFirst.mock.calls[0][0].where).toEqual({ id, userId: "guest" });
    expect(mocks.updateMany.mock.calls[0][0]).toMatchObject({
      where: { userId: "guest", updatedAt: stored.updatedAt, status: { not: "CLOSED" } },
      data: { builderReadAt: null, testerRepliedAt: expect.any(Date), replyReadAt: expect.any(Date) },
    });
    mocks.findFirst.mockResolvedValueOnce({ ...stored, testerRepliedAt: stored.updatedAt });
    expect((await update(request({ ...edit, builderReply: " Thanks! " }, "PATCH"), context)).status).toBe(200);
    expect(mocks.updateMany.mock.calls[1][0].data.builderReadAt).toBeInstanceOf(Date);
    expect(mocks.append.mock.calls.map(([arg]) => arg.data)).toEqual([
      { reportId: id, body: body.body.trim(), author: "TESTER", createdAt: expect.any(Date) },
      { reportId: id, body: "Thanks!", author: "BUILDER", createdAt: expect.any(Date) },
    ]);
  });

  it("rejects forged, revoked, missing, stale and closed conversations", async () => {
    mocks.session.mockResolvedValueOnce(null);
    expect((await message(request(body), context)).status).toBe(401);
    for (const invalid of [{ author: "BUILDER" }, { body: " " }, { body: "x".repeat(2001) }]) {
      expect((await message(request({ ...body, ...invalid }), context)).status).toBe(400);
    }
    mocks.release.mockResolvedValueOnce({ decision: { canSubmitFeedback: false } });
    expect((await message(request(body), context)).status).toBe(404);
    mocks.findFirst.mockResolvedValueOnce(null);
    expect((await message(request(body), context)).status).toBe(404);
    mocks.updateMany.mockResolvedValue({ count: 0 });
    expect((await message(request(body), context)).status).toBe(409);
    expect((await update(request({ ...edit, builderReply: "Retry" }, "PATCH"), context)).status).toBe(409);
    expect(mocks.append).not.toHaveBeenCalled();
  });

  it("only lets the owner acknowledge the last tester message without changing the report revision", async () => {
    const mark = () => builderRead(request({ testerRepliedAt: updatedAt }), context);
    mocks.findFirst.mockResolvedValueOnce(null);
    expect((await mark()).status).toBe(409);
    expect((await mark()).status).toBe(200);
    expect(mocks.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id, testerRepliedAt: stored.updatedAt, builderReadAt: null, release: { project: { ownerId: "owner" } } },
      data: { updatedAt: stored.updatedAt, builderReadAt: expect.any(Date) },
    });
  });
});

describe("private opt-in emails", () => {
  const subscribed = { ...stored, notifyByEmail: true };
  const reply = { ...edit, builderReply: "Private details" };
  beforeEach(() => { mocks.findFirst.mockResolvedValue(subscribed); });

  it("only offers personal invitations explicitly and never overrides a revoked tester or another audience", async () => {
    const needs = (code: string) => ({ ...access, decision: {
      canSubmitFeedback: false, canViewMetadata: false, reasons: [{ blocking: true, code }],
    } });
    for (const code of ["GROUP_REQUIRED", "TESTER_REVOKED", "WALLET_NOT_ALLOWLISTED", "INVITE_FULL"]) {
      mocks.release.mockResolvedValueOnce(access).mockResolvedValueOnce(needs(code));
      expect((await update(request({ ...ready, offerInvite: true }, "PATCH"), context)).status).toBe(409);
    }
    mocks.release.mockResolvedValueOnce(access).mockResolvedValueOnce(needs("INVITE_REQUIRED"));
    expect((await update(request(ready, "PATCH"), context)).status).toBe(409);
    expect(mocks.updateMany).not.toHaveBeenCalled();
    mocks.release.mockResolvedValueOnce(access).mockResolvedValueOnce(needs("INVITE_REQUIRED"));
    expect((await update(request({ ...ready, offerInvite: true }, "PATCH"), context)).status).toBe(200);
    expect(mocks.updateMany.mock.calls[0][0].data.retestInviteOffered).toBe(true);
  });

  it.each([reply, ready, { ...ready, builderReply: reply.builderReply }])("notifies once for a new reply or retest", async body => {
    mocks.findFirst.mockResolvedValueOnce(subscribed).mockResolvedValueOnce({ ...subscribed, targetReleaseId });
    expect((await update(request(body, "PATCH"), context)).status).toBe(200);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    const email = mocks.send.mock.calls[0][0];
    expect(email).toMatchObject({ to: access.user.email, actionUrl: "https://hub.example.test/tester/feedback#" + id });
    for (const secret of [reply.builderReply, targetReleaseId, "2.0"]) expect(JSON.stringify(email)).not.toContain(secret);
  });

  it("skips opted-out, anonymous, unverified, synthetic or revoked accounts and stale saves", async () => {
    mocks.findFirst.mockResolvedValueOnce(stored);
    await update(request(reply, "PATCH"), context);
    mocks.findFirst.mockResolvedValueOnce(subscribed).mockResolvedValueOnce(null);
    await update(request(reply, "PATCH"), context);
    for (const user of [{ emailVerified: false }, { isAnonymous: true }, { email: "wallet@seekerhub.local" }]) {
      mocks.release.mockResolvedValueOnce({ ...access, user: { ...access.user, ...user } });
      await update(request(reply, "PATCH"), context);
    }
    mocks.release.mockResolvedValueOnce(null);
    await update(request(reply, "PATCH"), context);
    mocks.findFirst.mockResolvedValue({ ...subscribed, targetReleaseId });
    mocks.release.mockResolvedValueOnce(access).mockResolvedValueOnce(null);
    await update(request(ready, "PATCH"), context);
    mocks.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await update(request(reply, "PATCH"), context)).status).toBe(409);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("notifies when the target changes without a new reply, even for the same version name", async () => {
    mocks.findFirst.mockResolvedValueOnce({ ...subscribed, status: ready.status, targetReleaseId: releaseId, targetVersion: "2.0" })
      .mockResolvedValueOnce({ ...subscribed, targetReleaseId });
    expect((await update(request(ready, "PATCH"), context)).status).toBe(200);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.updateMany.mock.calls[0][0].data).toMatchObject({ repliedAt: expect.any(Date) });
    expect(mocks.updateMany.mock.calls[0][0].data).not.toHaveProperty("replyReadAt");
  });

  it("keeps a successful update when the provider fails", async () => {
    mocks.send.mockRejectedValueOnce(new Error("delivery failed"));
    expect((await update(request(reply, "PATCH"), context)).status).toBe(200);
    expect(mocks.updateMany).toHaveBeenCalledTimes(1);
  });

  it("only lets the author opt out and preserves the report revision", async () => {
    const off = () => disable(request({ notifyByEmail: false }, "PATCH"), context);
    mocks.session.mockResolvedValueOnce(null);
    expect((await off()).status).toBe(401);
    expect((await disable(request({ notifyByEmail: true }, "PATCH"), context)).status).toBe(400);
    mocks.findFirst.mockResolvedValueOnce(null);
    expect((await off()).status).toBe(404);
    expect((await off()).status).toBe(200);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id, userId: "guest", updatedAt: stored.updatedAt },
      data: { notifyByEmail: false, updatedAt: stored.updatedAt },
    });
  });
});
