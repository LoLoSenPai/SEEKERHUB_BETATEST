import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/invites/[token]/claim/route";
import { hashInviteToken } from "@/src/lib/invite";

const mocks = vi.hoisted(() => ({ session: vi.fn(), limit: vi.fn(), transaction: vi.fn() }));
vi.mock("@/src/lib/auth", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("@/src/lib/rate-limit", () => ({ consumeRateLimit: mocks.limit, RATE_LIMITS: { claim: {} } }));
vi.mock("@/src/lib/db", () => ({ prisma: { $transaction: mocks.transaction } }));

const link = {
  id: "invite", maxUses: 1, projectId: "app", project: { deletedAt: null },
  testerGroupId: "qa", testerGroup: { projectId: "app" },
  releaseId: "release", release: { projectId: "app", status: "PUBLISHED", deletedAt: null },
};
const identity = { testerAccesses: [], testerMemberships: [], wallets: [] };
const tx = {
  $queryRaw: vi.fn(), inviteLink: { findUnique: vi.fn() },
  inviteClaim: { findUnique: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn() },
  user: { findUnique: vi.fn() }, testerAccess: { create: vi.fn() },
  testerMembership: { create: vi.fn() }, release: { findMany: vi.fn() },
};

function claim() {
  return POST(new Request("http://localhost/api/invites/token/claim", { method: "POST" }), {
    params: Promise.resolve({ token: "token" }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "tester" } });
  mocks.transaction.mockImplementation((work) => work(tx));
  tx.inviteLink.findUnique.mockResolvedValue(link);
  tx.user.findUnique.mockResolvedValue(identity);
  tx.inviteClaim.findUnique.mockResolvedValue(null);
  tx.inviteClaim.count.mockResolvedValue(0);
  tx.inviteClaim.create.mockResolvedValue({ id: "new" });
  tx.release.findMany.mockResolvedValue([{ accessPolicy: { testerGroupId: "qa", walletEntries: [] } }]);
});

describe("POST invite claim", () => {
  it("authenticates before looking up a token", async () => {
    mocks.session.mockResolvedValue(null);
    expect((await claim()).status).toBe(401);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([null, { id: "pending", grantedAt: null }])("rejects a full invite without creating access or metadata rights (%j)", async (existing) => {
    tx.inviteClaim.findUnique.mockResolvedValue(existing);
    tx.inviteClaim.count.mockResolvedValue(1);
    const response = await claim();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ code: "INVITE_FULL", error: expect.stringMatching(/full/i) });
    expect(tx.inviteClaim.count).toHaveBeenCalledWith({ where: { inviteLinkId: "invite", grantedAt: { not: null } } });
    expect(tx.inviteClaim.create).not.toHaveBeenCalled();
    expect(tx.testerAccess.create).not.toHaveBeenCalled();
    expect(tx.inviteClaim.update).not.toHaveBeenCalled();
    expect(tx.testerMembership.create).not.toHaveBeenCalled();
  });

  it("reopens the same grant without counting a second place", async () => {
    tx.inviteClaim.findUnique.mockResolvedValue({ id: "old", grantedAt: new Date() });
    const response = await claim();
    expect(await response.json()).toEqual({ ok: true, status: "granted", redirectTo: "/tester/releases/release" });
    expect(tx.inviteClaim.count).not.toHaveBeenCalled();
    expect(tx.inviteClaim.create).not.toHaveBeenCalled();
    expect(tx.testerMembership.create).not.toHaveBeenCalled();
  });

  it("locks by token hash before reading and allocating in one transaction", async () => {
    expect((await (await claim()).json()).status).toBe("granted");
    expect(mocks.limit).toHaveBeenCalledOnce();
    expect(mocks.transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(tx.$queryRaw.mock.calls[0][0].join("")).toContain("FOR UPDATE");
    expect(tx.$queryRaw.mock.calls[0][1]).toBe(hashInviteToken("token"));
    expect(tx.$queryRaw).toHaveBeenCalledBefore(tx.inviteLink.findUnique);
    expect(tx.inviteClaim.count).toHaveBeenCalledBefore(tx.inviteClaim.create);
    expect(tx.inviteClaim.update).toHaveBeenCalledWith({ where: { id: "new" }, data: { grantedAt: expect.any(Date) } });
    expect(tx.testerMembership.create).toHaveBeenCalledOnce();
  });

  it("returns full rather than stale success when another tester wins on retry", async () => {
    mocks.transaction.mockImplementationOnce(async (work) => {
      await work(tx);
      tx.inviteClaim.count.mockResolvedValue(1);
      throw { code: "P2034" };
    });
    const response = await claim();
    expect(response.status).toBe(409);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.inviteClaim.count).toHaveBeenCalledTimes(2);
    expect(tx.inviteClaim.update).toHaveBeenCalledOnce();
  });

  it("keeps an unmet wallet requirement pending without consuming an unlimited place", async () => {
    tx.inviteLink.findUnique.mockResolvedValue({ ...link, maxUses: null });
    tx.release.findMany.mockResolvedValue([{ accessPolicy: { walletEntries: [{ address: "private" }] } }]);
    expect(await (await claim()).json()).toEqual({ ok: true, status: "pending", redirectTo: "/tester/releases/release" });
    expect(tx.inviteClaim.count).not.toHaveBeenCalled();
    expect(tx.inviteClaim.create).toHaveBeenCalledOnce();
    expect(tx.inviteClaim.update).not.toHaveBeenCalled();
    expect(tx.testerMembership.create).not.toHaveBeenCalled();
  });

  it.each(["removed", "project-blocked", "claim-revoked"])("denies %s even with an old grant", async (reason) => {
    const revokedAt = new Date();
    tx.user.findUnique.mockResolvedValue({ ...identity,
      testerMemberships: reason === "removed" ? [{ testerGroupId: "qa", revokedAt }] : [],
      testerAccesses: reason === "project-blocked" ? [{ revokedAt }] : [],
    });
    tx.inviteClaim.findUnique.mockResolvedValue({ grantedAt: new Date(), revokedAt: reason === "claim-revoked" ? revokedAt : null });
    expect((await claim()).status).toBe(403);
    expect(tx.testerMembership.create).not.toHaveBeenCalled();
  });

  it("rejects another link to the removed group before creating a pending claim", async () => {
    tx.user.findUnique.mockResolvedValue({ ...identity, testerMemberships: [{ testerGroupId: "qa", revokedAt: new Date() }] });
    expect((await claim()).status).toBe(403);
    expect(tx.inviteClaim.create).not.toHaveBeenCalled();
  });
});
