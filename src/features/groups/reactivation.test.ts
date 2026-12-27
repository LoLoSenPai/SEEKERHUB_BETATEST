import { beforeEach, expect, it, vi } from "vitest";
import { claimInvite } from "@/src/lib/invite-access";
import { getProjectTesterLabel } from "@/src/lib/tester-identity.server";
import { allowGroupInviteAction, reactivateTesterAccessAction } from "./actions";

const mocks = vi.hoisted(() => ({ transaction: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/src/lib/db", () => ({ prisma: { $transaction: mocks.transaction } }));
vi.mock("@/src/lib/session", () => ({ requireBuilderSession: async () => ({ user: { id: "owner" } }) }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));

const tx = {
  testerMembership: { findFirst: vi.fn(), delete: vi.fn(), create: vi.fn() },
  testerAccess: { findFirst: vi.fn(), update: vi.fn() },
  inviteClaim: { updateMany: vi.fn(), findUnique: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn() },
  auditLog: { create: vi.fn() },
  $queryRaw: vi.fn(),
  inviteLink: { findUnique: vi.fn() },
  user: { findUnique: vi.fn() },
  release: { findMany: vi.fn() },
};
const revokedAt = new Date("2025-01-01");
const scope = { projectId: "app", testerGroupId: "qa", userId: "tester" };
const membership = {
  ...scope, revokedAt, inviteLinkId: "old", project: { slug: "my-app" },
  testerGroup: { projectId: "app" },
  user: { id: "tester", name: "Anonymous", isAnonymous: false, email: "temp-user@seekerhub.local" },
};
let form: FormData;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.transaction.mockImplementation((work) => work(tx));
  tx.testerMembership.findFirst.mockResolvedValue(membership);
  tx.testerAccess.findFirst.mockResolvedValue({ id: "access", project: membership.project });
  form = new FormData();
  form.set("membershipId", "removed");
  form.set("confirmGroupInvite", "allow");
  form.set("projectId", "app");
  form.set("userId", "tester");
});

it("requires separate explicit confirmations for the project and the group", async () => {
  await expect(reactivateTesterAccessAction(form)).rejects.toThrow("Confirm");
  form.set("confirmProjectReactivation", "reactivate");
  form.delete("confirmGroupInvite");
  expect(await allowGroupInviteAction(null, form)).toMatchObject({ error: expect.stringContaining("Confirm") });
  expect(mocks.transaction).not.toHaveBeenCalled();
});

it("lifts only the project block and leaves the group denial intact", async () => {
  form.set("confirmProjectReactivation", "reactivate");
  await reactivateTesterAccessAction(form);
  expect(tx.testerAccess.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { projectId: "app", userId: "tester", revokedAt: { not: null }, project: { ownerId: "owner", deletedAt: null } },
  }));
  expect(tx.testerAccess.update).toHaveBeenCalledExactlyOnceWith({ where: { id: "access" }, data: { revokedAt: null } });
  expect(tx.inviteClaim.updateMany).not.toHaveBeenCalled();
  expect(tx.testerMembership.delete).not.toHaveBeenCalled();
  expect(tx.testerMembership.create).not.toHaveBeenCalled();
});

it.each([null, { ...membership, revokedAt: null }, { ...membership, testerGroup: { projectId: "other" } }])(
  "rejects a missing, active or inconsistent membership without changing rights",
  async (row) => {
    tx.testerMembership.findFirst.mockResolvedValue(row);
    expect(await allowGroupInviteAction(null, form)).toHaveProperty("error");
    expect(tx.testerMembership.delete).not.toHaveBeenCalled();
    expect(tx.inviteClaim.updateMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  },
);

it("requires active project access even on direct submission", async () => {
  tx.testerAccess.findFirst.mockResolvedValue(null);
  expect(await allowGroupInviteAction(null, form)).toEqual({ error: "Reactivate project access first." });
  expect(tx.testerAccess.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { projectId: "app", userId: "tester", revokedAt: null },
  }));
  expect(tx.testerMembership.delete).not.toHaveBeenCalled();
  expect(tx.inviteClaim.updateMany).not.toHaveBeenCalled();
  expect(tx.auditLog.create).not.toHaveBeenCalled();
});

it("only removes the owned denial, closing stale claims without clearing grantedAt or allocating a place", async () => {
  form.set("projectId", "other");
  form.set("userId", "other");
  form.set("testerGroupId", "other");
  expect(await allowGroupInviteAction(null, form)).toEqual({ testerLabel: getProjectTesterLabel("my-app", membership.user) });
  expect(tx.testerMembership.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: "removed", revokedAt: { not: null }, project: { ownerId: "owner", deletedAt: null } },
  }));
  expect(tx.inviteClaim.updateMany).toHaveBeenCalledExactlyOnceWith({
    where: { userId: "tester", revokedAt: null, inviteLink: { projectId: "app", testerGroupId: "qa" } },
    data: { revokedAt: expect.any(Date) },
  });
  expect(tx.testerMembership.delete).toHaveBeenCalledExactlyOnceWith({ where: { id: "removed", ...scope, revokedAt } });
  expect(tx.testerAccess.update).not.toHaveBeenCalled();
  expect(tx.testerMembership.create).not.toHaveBeenCalled();
  expect(tx.inviteClaim.create).not.toHaveBeenCalled();
  expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({
    actorUserId: "owner", targetId: "removed", action: "tester.group_invite_allowed",
    metadataJson: expect.objectContaining(scope),
  }) });
  expect(mocks.revalidate).toHaveBeenCalledWith("/builder/apps/my-app/groups");
});

it("keeps the previous link blocked and requires a place and verification before rejoining through a different link", async () => {
  let blocked = true;
  let verified = false;
  tx.testerMembership.delete.mockImplementation(() => { blocked = false; });
  tx.user.findUnique.mockImplementation(() => ({
    testerAccesses: [{ revokedAt: null }],
    testerMemberships: blocked ? [membership] : [],
    wallets: verified ? [{ seekerGenesisVerificationExpiresAt: new Date(Date.now() + 60_000) }] : [],
  }));
  const link = { projectId: "app", testerGroupId: "qa", testerGroup: membership.testerGroup, project: {}, maxUses: 1 };
  tx.inviteLink.findUnique.mockResolvedValue({ id: "new", ...link });
  tx.inviteClaim.findUnique.mockResolvedValue(null);
  tx.release.findMany.mockResolvedValue([{ accessPolicy: { testerGroupId: "qa", requireVerifiedSeeker: true, walletEntries: [] } }]);
  const claim = () => claimInvite("new-token", "tester");
  await expect(claim()).rejects.toMatchObject({ code: "INVITE_ACCESS_REVOKED" });
  await allowGroupInviteAction(null, form);

  tx.inviteLink.findUnique.mockResolvedValueOnce({ id: "old", ...link });
  tx.inviteClaim.findUnique.mockResolvedValueOnce({ id: "old-claim", grantedAt: new Date("2024-12-01"), revokedAt });
  await expect(claimInvite("old-token", "tester")).rejects.toMatchObject({ code: "INVITE_ACCESS_REVOKED" });
  tx.inviteClaim.count.mockResolvedValueOnce(1).mockResolvedValue(0);
  await expect(claim()).rejects.toMatchObject({ code: "INVITE_FULL" });
  expect(tx.inviteClaim.count).toHaveBeenCalledWith({ where: { inviteLinkId: "new", grantedAt: { not: null } } });
  expect(tx.inviteClaim.create).not.toHaveBeenCalled();

  const pending = { id: "new-claim", grantedAt: null, revokedAt: null };
  tx.inviteClaim.create.mockResolvedValue(pending);
  await expect(claim()).resolves.toMatchObject({ status: "pending" });
  expect(tx.testerMembership.create).not.toHaveBeenCalled();
  expect(tx.inviteClaim.update).not.toHaveBeenCalled();
  verified = true;
  tx.inviteClaim.findUnique.mockResolvedValue(pending);
  await expect(claim()).resolves.toMatchObject({ status: "granted" });
  expect(tx.inviteClaim.update).toHaveBeenCalledExactlyOnceWith({ where: { id: "new-claim" }, data: { grantedAt: expect.any(Date) } });
  expect(tx.testerMembership.create).toHaveBeenCalledExactlyOnceWith({
    data: { ...scope, source: "INVITE_LINK", inviteLinkId: "new" },
  });
});
