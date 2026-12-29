import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/src/lib/errors";
import { executeAction, proposalSchemas } from "./execute";

const mocks = vi.hoisted(() => ({
  builder: vi.fn(), count: vi.fn(), create: vi.fn(), project: vi.fn(), edit: vi.fn(), audit: vi.fn(),
  release: vi.fn(), invite: vi.fn(), rate: vi.fn(), access: vi.fn(), report: vi.fn(),
  update: vi.fn(), append: vi.fn(), notify: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/src/lib/db", () => {
  const tx = {
    builderProfile: { findUnique: mocks.builder },
    appProject: { count: mocks.count, create: mocks.create, findFirst: mocks.project, updateMany: mocks.edit },
    release: { findFirst: mocks.release }, inviteLink: { create: mocks.invite }, auditLog: { create: mocks.audit },
    feedbackReport: { findFirst: mocks.report, updateMany: mocks.update }, feedbackMessage: { create: mocks.append },
  };
  return { prisma: { ...tx, $transaction: (work: (db: typeof tx) => unknown) => work(tx) } };
});
vi.mock("@/src/lib/invite", () => ({
  createInviteToken: () => "private-token", hashInviteToken: () => "hash", encryptInviteToken: () => "cipher",
}));
vi.mock("@/src/lib/rate-limit", () => ({ consumeRateLimit: mocks.rate, RATE_LIMITS: { feedback: { limit: 10 } } }));
vi.mock("@/src/features/projects/queries", () => ({ getTesterRelease: mocks.access }));
vi.mock("@/src/features/feedback/feedback-email", () => ({ notifyFeedbackUpdate: mocks.notify }));

const projectId = "cp12345678901234567890123";
const releaseId = "cr12345678901234567890123";
const feedbackId = "cf12345678901234567890123";
const request = new Request("https://example.test/approve");
const expectedUpdatedAt = "2026-04-04T08:15:00.123Z";
const updatedAt = new Date(expectedUpdatedAt);
const owner = { ownerId: "owner", deletedAt: null };
const listing = { projectId, name: "Notes", description: "My notes" };
const invite = { projectId, releaseId, label: "QA" };
const reply = { projectId, feedbackId, message: " Thanks! " };
const retest = { ...reply, releaseId };
const report = {
  release: { projectId, project: { slug: "notes" } }, releaseId: "original", userId: "tester",
  status: "NEW", notifyByEmail: true, updatedAt,
};
const access = { release: { projectId }, decision: { canViewMetadata: true, canSubmitFeedback: true } };
const run = (tool: string, input: unknown) => executeAction(tool, input, "owner", request);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.builder.mockResolvedValue({ status: "ACTIVE", maxProjects: 1 });
  mocks.count.mockResolvedValue(0);
  mocks.create.mockResolvedValue({ slug: "notes" });
  mocks.project.mockResolvedValue({ slug: "notes", updatedAt });
  mocks.edit.mockResolvedValue({ count: 1 });
  mocks.release.mockResolvedValue({ id: releaseId, versionCode: 42, versionName: "2.0", updatedAt,
    accessPolicy: { allowPreviousReleases: false } });
  mocks.invite.mockResolvedValue({ id: "link", tokenCiphertext: "cipher" });
  mocks.report.mockResolvedValue(report);
  mocks.access.mockResolvedValue(access);
  mocks.update.mockResolvedValue({ count: 1 });
});

describe("approved proposals", () => {
  it("reserves revision checks for the server and rejects extra capabilities", async () => {
    const proposals = { create_app: { name: "Notes" }, update_listing: listing, create_invite: invite,
      reply_feedback: reply, request_retest: retest };
    for (const key of Object.keys(proposalSchemas) as (keyof typeof proposalSchemas)[]) {
      const schema = proposalSchemas[key];
      expect(schema.safeParse(proposals[key]).success).toBe(true);
      expect(schema.safeParse({ ...proposals[key], expectedUpdatedAt }).success).toBe(false);
    }
    expect(proposalSchemas.request_retest.safeParse({ ...retest, expectedTargetVersionCode: 42 }).success).toBe(false);
    await expect(run("publish_build", {})).rejects.toMatchObject({ code: "UNKNOWN_ACTION" });
    await expect(run("update_listing", { ...listing, visibility: "PUBLIC" })).rejects.toBeInstanceOf(AppError);
    await expect(run("update_listing", { name: "Notes", projectId })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(run("reply_feedback", retest)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(mocks.project).not.toHaveBeenCalled();
    expect(mocks.rate).not.toHaveBeenCalled();
  });

  it("creates within the active builder's quota with the existing audit", async () => {
    expect(await run("create_app", { name: "Notes" })).toEqual({ url: "/builder/apps/notes" });
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({ ownerId: "owner", name: "Notes" });
    expect(mocks.audit.mock.calls[0][0].data).toMatchObject({ actorUserId: "owner", action: "project.created" });
    mocks.count.mockResolvedValue(1);
    await expect(run("create_app", { name: "Other" })).rejects.toMatchObject({ code: "PROJECT_QUOTA_EXCEEDED" });
    expect(mocks.create).toHaveBeenCalledOnce();
  });

  it("updates only the profile without clearing an omitted publisher, conditional on owner and revision", async () => {
    expect(await run("update_listing", { ...listing, expectedUpdatedAt })).toEqual({ url: "/builder/apps/notes/profile" });
    expect(mocks.project.mock.calls[0][0].where).toEqual({ id: projectId, ...owner });
    expect(mocks.edit).toHaveBeenCalledWith({
      where: { id: projectId, ...owner, updatedAt },
      data: { name: "Notes", description: "My notes", updatedAt: expect.any(Date) },
    });
    expect(mocks.audit.mock.calls[0][0].data).toMatchObject({ action: "project.updated", targetId: projectId });
    mocks.edit.mockResolvedValue({ count: 0 });
    await expect(run("update_listing", listing)).rejects.toMatchObject({ code: "STALE_PROJECT" });
    expect(mocks.audit).toHaveBeenCalledOnce();
  });

  it.each([
    ["update_listing", listing, "STALE_PROJECT"], ["create_invite", invite, "STALE_TARGET"],
    ["reply_feedback", reply, "STALE_REPORT"], ["request_retest", retest, "STALE_REPORT"],
  ] as const)("denies stale %s before writing", async (tool, input, code) => {
    await expect(run(tool, { ...input, expectedUpdatedAt: "2026-04-04T08:15:00.122Z" }))
      .rejects.toMatchObject({ status: 409, code });
    for (const write of [mocks.edit, mocks.invite, mocks.audit, mocks.update, mocks.append, mocks.notify]) {
      expect(write).not.toHaveBeenCalled();
    }
  });
});

describe("release invitations", () => {
  it("binds the private build to its owner and returns only a builder URL", async () => {
    const expiresAt = "2099-01-01T10:00:00+02:00";
    expect(await run("create_invite", { ...invite, expectedUpdatedAt, expiresAt, maxUses: 3 }))
      .toEqual({ url: `/builder/apps/notes/invites?created=link&releaseId=${releaseId}` });
    expect(mocks.project.mock.calls[0][0].where).toEqual({ id: projectId, ...owner });
    expect(mocks.release.mock.calls[0][0].where).toMatchObject({
      projectId, id: releaseId, status: "PUBLISHED", deletedAt: null,
      OR: [{ betaListing: null }, { betaListing: { withdrawnAt: { not: null } } }],
    });
    expect(mocks.invite.mock.calls[0][0].data).toMatchObject({
      ...invite, createdById: "owner", maxUses: 3, expiresAt: new Date(expiresAt), tokenHash: "hash", tokenCiphertext: "cipher",
    });
    expect(mocks.audit.mock.calls[0][0].data).toMatchObject({ action: "invite.created", targetId: "link" });
  });

  it("never falls back to project-wide access or bypasses a group, suspension or expiration", async () => {
    for (const bad of [{ releaseId: undefined }, { releaseId: null }, { testerGroupId: projectId },
      { maxUses: 0 }, { maxUses: 10001 }, { maxUses: "1" }, { expiresAt: "2099-01-01" }]) {
      await expect(run("create_invite", { ...invite, ...bad })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    }
    mocks.project.mockResolvedValueOnce(null).mockResolvedValueOnce({ betaSuspendedAt: updatedAt });
    mocks.release.mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ accessPolicy: { testerGroupId: "group", allowPreviousReleases: false } });
    for (const code of ["NOT_FOUND", "DISTRIBUTION_PAUSED", "STALE_TARGET", "GROUP_REQUIRED"]) {
      await expect(run("create_invite", invite)).rejects.toMatchObject({ code });
    }
    await expect(run("create_invite", { ...invite, expiresAt: "2000-01-01T00:00:00Z" }))
      .rejects.toMatchObject({ code: "INVITE_EXPIRED" });
    expect(mocks.invite).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("rejects links that grant older builds or lack an access policy", async () => {
    for (const accessPolicy of [{ allowPreviousReleases: true }, null]) {
      mocks.release.mockResolvedValueOnce({ accessPolicy });
      await expect(run("create_invite", invite)).rejects.toMatchObject({ code: "INVITE_SCOPE" });
    }
    expect(mocks.invite).not.toHaveBeenCalled();
  });

  it("does not propagate provider error details", async () => {
    mocks.invite.mockRejectedValueOnce(new Error("private-token"));
    await expect(run("create_invite", invite)).rejects.toMatchObject({
      name: "AppError", status: 500, message: "Unable to execute this action.",
    });
  });
});

describe("feedback approval", () => {
  it("appends a reply without changing an existing retest or invitation", async () => {
    mocks.report.mockResolvedValue({ ...report, status: "READY_TO_RETEST", builderReply: "Thanks!",
      targetReleaseId: releaseId, retestInviteOffered: true });
    expect(await run("reply_feedback", { ...reply, expectedUpdatedAt }))
      .toEqual({ url: `/builder/feedback?app=notes#${feedbackId}` });
    expect(mocks.rate).toHaveBeenCalledWith({ request, action: "feedback.update", limit: 10, scope: feedbackId, userId: "owner" });
    const scope = { id: feedbackId, release: { projectId, deletedAt: null, project: owner } };
    expect(mocks.report.mock.calls[0][0].where).toEqual(scope);
    const { where, data } = mocks.update.mock.calls[0][0];
    expect(where).toMatchObject({ ...scope, releaseId: "original", updatedAt, userId: "tester" });
    expect(data).toEqual({ builderReply: "Thanks!", updatedAt: expect.any(Date), repliedAt: data.updatedAt, replyReadAt: null });
    expect(mocks.append).toHaveBeenCalledWith({
      data: { reportId: feedbackId, author: "BUILDER", body: "Thanks!", createdAt: data.updatedAt },
    });
    expect(mocks.notify).toHaveBeenCalledWith(feedbackId, data.updatedAt, false);
  });

  it("rechecks the exact build at write time and requires explicit invitation consent", async () => {
    mocks.access.mockImplementation(async id => id === releaseId ? {
      release: { projectId }, decision: { reasons: [{ blocking: true, code: "INVITE_REQUIRED" }] },
    } : access);
    const proposal = { ...retest, expectedUpdatedAt, expectedTargetVersionCode: 42 };
    await expect(run("request_retest", proposal)).rejects.toMatchObject({ code: "RETEST_INVITE_NEEDED" });
    expect(mocks.update).not.toHaveBeenCalled();
    await run("request_retest", { ...proposal, includeInvite: true });
    const target = { id: releaseId, projectId, versionCode: 42, deletedAt: null, status: "PUBLISHED" };
    expect(mocks.release.mock.calls[0][0].where).toEqual({ ...target, project: owner });
    const { where, data } = mocks.update.mock.calls[0][0];
    expect(where.release).toEqual({ projectId, deletedAt: null, project: { ...owner, releases: { some: target } } });
    expect(data).toMatchObject({ status: "READY_TO_RETEST", targetReleaseId: releaseId,
      targetVersion: "2.0", builderReply: "Thanks!", retestInviteOffered: true });
    expect(mocks.notify).toHaveBeenCalledWith(feedbackId, data.updatedAt, true);
    expect(mocks.invite).not.toHaveBeenCalled();
  });

  it("blocks rate-limited, foreign, inaccessible and racing updates without appending or notifying", async () => {
    mocks.rate.mockRejectedValueOnce(new AppError("Slow down", 429, "RATE_LIMITED"));
    await expect(run("reply_feedback", reply)).rejects.toMatchObject({ status: 429 });
    expect(mocks.report).not.toHaveBeenCalled();
    mocks.report.mockResolvedValueOnce(null);
    await expect(run("request_retest", retest)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.report.mock.calls[0][0].where.release).toMatchObject({ projectId, project: owner });
    mocks.report.mockResolvedValue({ ...report, status: "READY_TO_RETEST", targetReleaseId: releaseId });
    mocks.release.mockResolvedValueOnce(null);
    await expect(run("request_retest", { ...retest, expectedTargetVersionCode: 41 })).rejects.toMatchObject({ code: "STALE_TARGET" });
    expect(mocks.release.mock.calls[0][0].where).toMatchObject({ projectId, versionCode: 41 });
    mocks.access.mockResolvedValueOnce(access).mockResolvedValueOnce({ ...access, release: { projectId: "other" } });
    await expect(run("request_retest", retest)).rejects.toMatchObject({ code: "TARGET_UNAVAILABLE" });
    expect(mocks.update).not.toHaveBeenCalled();
    mocks.update.mockResolvedValueOnce({ count: 0 });
    await expect(run("request_retest", retest)).rejects.toMatchObject({ code: "STALE_REPORT" });
    expect(mocks.append).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
  });
});
