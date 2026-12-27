import { Prisma } from "@prisma/client";
import { after } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/releases/[releaseId]/publish/route";
import { publishReleaseInputSchema } from "./publish-input";
import { publishRelease } from "./publish";
import { appWideCounts } from "./publication-context";
import { prisma } from "@/src/lib/db";

const tx = vi.hoisted(() => ({
  release: { findFirst: vi.fn(), updateMany: vi.fn() },
  testerGroup: { findFirst: vi.fn() },
  user: { findMany: vi.fn() },
  accessPolicy: { upsert: vi.fn() },
  accessPolicyWalletEntry: { deleteMany: vi.fn() },
  inviteLink: { create: vi.fn(), findFirst: vi.fn() },
  auditLog: { create: vi.fn(), findFirst: vi.fn() },
}));
vi.mock("@/src/lib/db", () => ({
  prisma: { $transaction: vi.fn((run: (client: typeof tx) => unknown) => run(tx)) },
}));
vi.mock("next/server", async importOriginal => ({ ...await importOriginal<typeof import("next/server")>(), after: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/src/lib/session", () => ({ requireBuilderApiSession: async () => ({ user: { id: "owner" } }) }));
vi.mock("@/src/lib/invite-access", () => ({ reconcilePendingInviteGrants: vi.fn() }));
vi.mock("@/src/lib/invite", () => ({
  createInviteToken: () => "token", encryptInviteToken: () => "encrypted", hashInviteToken: () => "hash",
}));

const draft = {
  id: "draft", projectId: "app", project: { slug: "demo" }, status: "DRAFT", buildAsset: { validatedAt: new Date() },
  invitationDraft: { scope: "existing", testerGroupId: "qa", maxUses: null, expiresAt: null },
};
const existing = publishReleaseInputSchema.parse({
  changelog: "Notes", accessPolicy: { testerGroupId: "qa" }, invitation: { scope: "existing" },
});
const granted = (testerGroupId: string | null) => ({ inviteLink: { testerGroupId } });
const member = (testerGroupId: string, revokedAt: Date | null = null) => ({ testerGroupId, revokedAt });

beforeEach(() => {
  vi.clearAllMocks();
  tx.release.findFirst.mockImplementation(async ({ where }) => where.id ? draft : null);
  tx.release.updateMany.mockResolvedValue({ count: 1 });
  tx.testerGroup.findFirst.mockResolvedValue({ id: "qa" });
  tx.accessPolicy.upsert.mockResolvedValue({ id: "policy" });
  tx.user.findMany.mockResolvedValue([]);
});

describe("app-wide publication", () => {
  it("does not schedule pending grants or return private settings when reusing app-wide access", async () => {
    const request = (body: unknown) => POST(new Request("http://localhost/api/releases/draft/publish", {
      method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" },
    }), { params: Promise.resolve({ releaseId: "draft" }) });
    const denied = await request({ ...existing, matchingTesters: 42 });
    expect(denied.status).toBe(409);
    expect(await denied.json()).toMatchObject({ code: "NO_EXISTING_PLACES" });
    const published = await request({ ...existing, confirmEmptyAudience: true });
    expect(published.status).toBe(200);
    expect(await published.json()).toEqual({ releaseId: "draft", redirectTo: "/builder/apps/demo/releases/draft?published=1" });
    expect(after).not.toHaveBeenCalled();
    expect(tx.inviteLink.create).not.toHaveBeenCalled();
  });

  it("counts accounts, not links, and respects source and target group removals", async () => {
    const removed = member("old", new Date());
    tx.user.findMany.mockResolvedValueOnce([
      { inviteClaims: [granted("old")], testerMemberships: [removed, member("qa")] },
      { inviteClaims: [granted(null), granted("old"), granted("qa")], testerMemberships: [removed, member("qa")] },
      { inviteClaims: [granted(null)], testerMemberships: [member("qa", new Date())] },
      { inviteClaims: [granted("other")], testerMemberships: [member("other"), member("qa")] },
    ]);
    await expect(appWideCounts(tx as unknown as Prisma.TransactionClient, "app")).resolves.toEqual({
      total: 3, byGroup: { qa: 2, other: 1 },
    });
    const filter = { grantedAt: { not: null }, revokedAt: null, inviteLink: { projectId: "app", releaseId: null } };
    const query = tx.user.findMany.mock.calls[0][0];
    expect(query.where).toEqual({ inviteClaims: { some: filter }, testerAccesses: { none: { projectId: "app", revokedAt: { not: null } } } });
    expect(query.select.inviteClaims.where).toEqual(filter);
    expect(query.select.testerMemberships.where).toEqual({ projectId: "app" });
  });

  it("checks a zero group count again inside the transaction before writing, even when other testers exist", async () => {
    tx.user.findMany.mockResolvedValue([{ inviteClaims: [granted(null)], testerMemberships: [member("other")] }]);
    await expect(publishRelease("owner", "draft", { ...existing, confirmAudienceBroadening: true }))
      .rejects.toMatchObject({ code: "NO_EXISTING_PLACES", status: 409 });
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(tx.release.updateMany).not.toHaveBeenCalled();
    expect(tx.accessPolicy.upsert).not.toHaveBeenCalled();
    const result = await publishRelease("owner", "draft", { ...existing, confirmEmptyAudience: true });
    expect(result.inviteId).toBeNull();
    expect(tx.inviteLink.create).not.toHaveBeenCalled();
    expect(tx.release.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "PUBLISHED", invitationDraft: Prisma.DbNull }),
    }));
    expect(tx.accessPolicy.upsert.mock.calls[0][0].update.testerGroupId).toBe("qa");
  });

  it("requires a fresh empty confirmation if a transaction conflict removes the last matching place", async () => {
    tx.user.findMany.mockResolvedValueOnce([{ inviteClaims: [granted(null)], testerMemberships: [member("qa")] }]);
    tx.release.updateMany.mockRejectedValueOnce({ code: "P2034" });
    await expect(publishRelease("owner", "draft", existing)).rejects.toMatchObject({ code: "NO_EXISTING_PLACES" });
    expect(tx.user.findMany).toHaveBeenCalledTimes(2);
    expect(tx.accessPolicy.upsert).not.toHaveBeenCalled();
  });

  it("does not substitute empty confirmation for broadening compared with the last published policy", async () => {
    tx.release.findFirst.mockResolvedValueOnce(draft).mockResolvedValueOnce({
      versionName: "1", accessPolicy: { ...existing.accessPolicy, requireVerifiedSeeker: true, walletEntries: [] },
    });
    await expect(publishRelease("owner", "draft", { ...existing, confirmEmptyAudience: true }))
      .rejects.toMatchObject({ code: "AUDIENCE_CONFIRMATION_REQUIRED" });
    expect(tx.release.updateMany).not.toHaveBeenCalled();
  });

  it("requires explicit broadening for a project link, preserves limits and recovers after expiry without duplication", async () => {
    const invitation = { scope: "project" as const, maxUses: 8, expiresAt: "2099-12-01T10:00:00.000Z" };
    const input = { ...existing, invitation };
    await expect(publishRelease("owner", "draft", input)).rejects.toMatchObject({ code: "AUDIENCE_CONFIRMATION_REQUIRED" });
    tx.inviteLink.create.mockResolvedValueOnce({ id: "link" });
    await publishRelease("owner", "draft", { ...input, confirmAudienceBroadening: true });
    expect(tx.inviteLink.create.mock.calls[0][0].data).toMatchObject({
      releaseId: null, testerGroupId: "qa", maxUses: 8, expiresAt: new Date(invitation.expiresAt),
    });
    const expired = { ...input, invitation: { ...invitation, expiresAt: "2000-01-01T00:00:00.000Z" } };
    await expect(publishRelease("owner", "draft", { ...expired, confirmAudienceBroadening: true }))
      .rejects.toMatchObject({ code: "INVALID_INVITE_EXPIRATION" });
    tx.release.findFirst.mockResolvedValueOnce({ ...draft, status: "PUBLISHED" });
    tx.auditLog.findFirst.mockResolvedValueOnce({ metadataJson: { inviteId: "link" } });
    tx.inviteLink.findFirst.mockResolvedValueOnce({ id: "link" });
    await expect(publishRelease("owner", "draft", expired)).resolves.toMatchObject({ alreadyPublished: true, inviteId: "link" });
    expect(tx.inviteLink.create).toHaveBeenCalledTimes(1);
  });
});
