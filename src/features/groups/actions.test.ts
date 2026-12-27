import { beforeEach, describe, expect, it, vi } from "vitest";
import { removeGroupMemberAction, revokeTesterAccessAction } from "./actions";

const mocks = vi.hoisted(() => ({ transaction: vi.fn(), revalidate: vi.fn(), session: vi.fn() }));
vi.mock("@/src/lib/db", () => ({ prisma: { $transaction: mocks.transaction } }));
vi.mock("@/src/lib/session", () => ({ requireBuilderSession: mocks.session }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));

const tx = {
  testerMembership: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  testerAccess: { findFirst: vi.fn(), update: vi.fn() },
  inviteClaim: { updateMany: vi.fn() },
  auditLog: { create: vi.fn() },
};
const membership = {
  projectId: "app", testerGroupId: "qa", userId: "member",
  project: { slug: "my-app" }, testerGroup: { projectId: "app" },
};
let form: FormData;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "owner" } });
  mocks.transaction.mockImplementation((work) => work(tx));
  tx.testerMembership.findFirst.mockResolvedValue(membership);
  tx.testerAccess.findFirst.mockResolvedValue({ id: "access", project: membership.project });
  form = new FormData();
  form.set("membershipId", "membership");
  form.set("confirmGroupRemoval", "remove");
  form.set("projectId", "app");
  form.set("userId", "member");
});

describe("group removal", () => {
  it("does not accept an app-level confirmation instead of group removal", async () => {
    form.delete("confirmGroupRemoval");
    form.set("confirmProjectRevocation", "revoke");
    await expect(removeGroupMemberAction(form)).rejects.toThrow("Confirm");
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("only revokes the owned membership and its group claims, retaining seats and other access", async () => {
    form.set("userId", "someone-else");
    form.set("projectId", "another-app");
    await removeGroupMemberAction(form);
    expect(tx.testerMembership.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "membership", revokedAt: null, project: { ownerId: "owner", deletedAt: null } },
    }));
    expect(tx.testerMembership.update).toHaveBeenCalledWith({
      where: { id: "membership" }, data: { revokedAt: expect.any(Date) },
    });
    expect(tx.inviteClaim.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { userId: "member", revokedAt: null, inviteLink: { projectId: "app", testerGroupId: "qa" } },
      data: { revokedAt: expect.any(Date) },
    });
    expect(tx.testerAccess.update).not.toHaveBeenCalled();
    expect(tx.testerMembership.updateMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      action: "tester.group_removed", targetId: "membership", actorUserId: "owner",
    }) });
    expect(mocks.revalidate).toHaveBeenCalledWith("/builder/apps/my-app/groups");
  });

  it.each([null, { ...membership, testerGroup: { projectId: "foreign" } }])("rejects a missing or inconsistent membership", async (row) => {
    tx.testerMembership.findFirst.mockResolvedValue(row);
    await expect(removeGroupMemberAction(form)).rejects.toThrow("membership not found");
    expect(tx.testerMembership.update).not.toHaveBeenCalled();
    expect(tx.inviteClaim.updateMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
});

describe("project revocation", () => {
  it("requires explicit confirmation on the server", async () => {
    await expect(revokeTesterAccessAction(form)).rejects.toThrow("Confirm");
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("only targets an existing tester of an owned, active project", async () => {
    form.set("confirmProjectRevocation", "revoke");
    tx.testerAccess.findFirst.mockResolvedValue(null);
    await expect(revokeTesterAccessAction(form)).rejects.toThrow("not found");
    expect(tx.testerAccess.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { projectId: "app", userId: "member", revokedAt: null, project: { ownerId: "owner", deletedAt: null } },
    }));
    expect(tx.testerAccess.update).not.toHaveBeenCalled();
  });

  it("blocks all groups and links only for the confirmed app and user", async () => {
    form.set("confirmProjectRevocation", "revoke");
    await revokeTesterAccessAction(form);
    const data = { revokedAt: expect.any(Date) };
    expect(tx.testerAccess.update).toHaveBeenCalledWith({ where: { id: "access" }, data });
    expect(tx.testerMembership.updateMany).toHaveBeenCalledWith({ where: { projectId: "app", userId: "member", revokedAt: null }, data });
    expect(tx.inviteClaim.updateMany).toHaveBeenCalledWith({ where: { userId: "member", revokedAt: null, inviteLink: { projectId: "app" } }, data });
    expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: "tester.revoked" }) });
  });
});
