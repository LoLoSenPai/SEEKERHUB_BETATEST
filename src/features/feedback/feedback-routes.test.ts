import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as submit } from "@/app/api/feedback/route";
import { PATCH as update } from "@/app/api/feedback/[id]/route";
import { POST as read } from "@/app/api/feedback/[id]/read/route";
import { AppError } from "@/src/lib/errors";
import { hasUnreadReply, statusLabels } from "./feedback";

const mocks = vi.hoisted(() => ({
  session: vi.fn(), builder: vi.fn(), release: vi.fn(), rate: vi.fn(), device: vi.fn(),
  create: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(),
}));
vi.mock("@/src/lib/auth", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("@/src/lib/session", () => ({ requireBuilderApiSession: mocks.builder }));
vi.mock("@/src/lib/rate-limit", () => ({ consumeRateLimit: mocks.rate, RATE_LIMITS: { feedback: {} } }));
vi.mock("@/src/features/projects/queries", () => ({ getTesterRelease: mocks.release }));
vi.mock("@/src/lib/db", () => ({
  prisma: {
    feedbackReport: { create: mocks.create, findFirst: mocks.findFirst, updateMany: mocks.updateMany },
    deviceProfile: { findFirst: mocks.device },
  },
}));

const releaseId = "cl12345678901234567890123";
const id = "cf12345678901234567890123";
const context = { params: Promise.resolve({ id }) };
const updatedAt = "2026-10-12T10:20:30.000Z";
const report = { releaseId, description: "Nice!" };
const edit = { updatedAt, status: "IN_PROGRESS" };
function request(body: unknown, method = "POST") {
  return new Request("https://example.test/api/feedback", {
    method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "guest", isAnonymous: true } });
  mocks.builder.mockResolvedValue({ user: { id: "owner" } });
  mocks.release.mockResolvedValue({ decision: { canViewMetadata: true, canSubmitFeedback: true } });
  mocks.create.mockResolvedValue({ id });
  mocks.findFirst.mockResolvedValue({ releaseId, updatedAt: new Date(updatedAt), builderReply: null, repliedAt: null });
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
      deviceProfileId, userId: "guest", deviceContextJson: { source: "persisted-device-profile", profileId: deviceProfileId },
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
    mocks.findFirst.mockResolvedValueOnce({ builderReply: "Looking into it", repliedAt: new Date(updatedAt) });
    const response = await update(request({
      ...edit, status: "READY_TO_RETEST", targetVersion: " 2.0 ", builderReply: " Try again ",
    }, "PATCH"), context);
    expect(response.status).toBe(200);
    const scope = { id, release: { deletedAt: null, project: { ownerId: "owner", deletedAt: null } } };
    expect(mocks.findFirst.mock.calls[0][0].where).toEqual(scope);
    const { where, data } = mocks.updateMany.mock.calls[0][0];
    expect(where).toEqual({ ...scope, updatedAt: new Date(updatedAt) });
    expect(data).toEqual({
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
    mocks.findFirst.mockResolvedValueOnce({ builderReply: "Thanks!" });
    expect((await update(request({ ...edit, status, builderReply: "Thanks!", targetVersion: "" }, "PATCH"), context)).status).toBe(200);
    expect(mocks.updateMany.mock.calls[0][0].data).toEqual({ status, targetVersion: null });
  });

  it("keeps an existing reply on status-only updates", async () => {
    await update(request(edit, "PATCH"), context);
    expect(mocks.updateMany.mock.calls[0][0].data).toEqual({ status: edit.status });
  });

  it.each([{ status: "DONE" }, { builderReply: " " }, { targetVersion: "x".repeat(33) }, { userId: "other" }])(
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
});
