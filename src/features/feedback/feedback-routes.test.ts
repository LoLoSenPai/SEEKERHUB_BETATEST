import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as submit } from "@/app/api/feedback/route";
import { PATCH as update } from "@/app/api/feedback/[id]/route";
import { POST as read } from "@/app/api/feedback/[id]/read/route";
import { POST as retest } from "@/app/api/feedback/[id]/retest/route";
import { PATCH as disable } from "@/app/api/feedback/[id]/notifications/route";
import { AppError } from "@/src/lib/errors";
import { hasUnreadReply, statusLabels } from "./feedback";

const mocks = vi.hoisted(() => ({
  session: vi.fn(), builder: vi.fn(), release: vi.fn(), rate: vi.fn(), device: vi.fn(),
  create: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), target: vi.fn(), result: vi.fn(), send: vi.fn(),
}));
vi.mock("@/src/lib/email", () => ({ sendTransactionalEmail: mocks.send }));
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
      feedbackReport: { updateMany: mocks.updateMany }, feedbackRetest: { create: mocks.result },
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
  releaseId, userId: "guest", updatedAt: new Date(updatedAt), builderReply: null, repliedAt: null,
  release: { projectId: "app" }, status: "NEW", notifyByEmail: false, targetReleaseId: null,
};
const access = {
  decision: { canViewMetadata: true, canSubmitFeedback: true }, release: { projectId: "app" },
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
  mocks.findFirst.mockResolvedValue(stored);
  mocks.updateMany.mockResolvedValue({ count: 1 });
});

describe("feedback submission", () => {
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
    expect(write.where).toEqual({ id, userId: "guest", repliedAt: data.repliedAt, updatedAt: new Date(updatedAt), replyReadAt: null });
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

describe("retest results", () => {
  const pending = { ...stored, status: ready.status, targetReleaseId, repliedAt: stored.updatedAt, replyReadAt: null };
  const answer = { updatedAt, releaseId: targetReleaseId, fixed: true };
  beforeEach(() => { mocks.findFirst.mockResolvedValue(pending); });

  it.each([[true, "FIXED"], [false, "IN_PROGRESS"]] as const)("claims the pending request for fixed=%s", async (fixed, status) => {
    const response = await retest(request({ ...answer, fixed }), context);
    expect(await response.json()).toEqual({ id, status });
    expect(mocks.findFirst.mock.calls[0][0].where).toEqual({ id, userId: "guest" });
    expect(mocks.release.mock.calls).toEqual([[releaseId, "guest"], [targetReleaseId, "guest"]]);
    expect(mocks.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id, userId: "guest", releaseId, status: ready.status, targetReleaseId, updatedAt: stored.updatedAt,
        targetRelease: { projectId: "app", deletedAt: null, status: "PUBLISHED" } },
      data: { status, replyReadAt: expect.any(Date) },
    });
    expect(mocks.result).toHaveBeenCalledWith({ data: { reportId: id, releaseId: targetReleaseId, fixed } });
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

describe("private opt-in emails", () => {
  const subscribed = { ...stored, notifyByEmail: true };
  const reply = { ...edit, builderReply: "Private details" };
  beforeEach(() => { mocks.findFirst.mockResolvedValue(subscribed); });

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
    expect(mocks.updateMany.mock.calls[0][0].data).toMatchObject({ repliedAt: expect.any(Date), replyReadAt: null });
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
