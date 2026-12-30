import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/live/invite/[token]/route";
import InvitePage, { metadata } from "@/app/live/invite/[token]/page";
import { ThemeProvider } from "@/src/components/theme/theme-provider";
import { acceptStoreInvite, createStoreInvite, isStoreInviteToken, revokeStoreInvite } from "./invitations";

const mocks = vi.hoisted(() => {
  const tx = {
    session: { findFirst: vi.fn() },
    storeLink: { findFirst: vi.fn() },
    testerAccess: { findUnique: vi.fn() },
    storeInvite: {
      count: vi.fn(), create: vi.fn(), deleteMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn(),
    },
  };
  return {
    tx, transaction: vi.fn(), owner: vi.fn(), context: vi.fn(), refresh: vi.fn(),
    session: vi.fn(), rate: vi.fn(),
  };
});

vi.mock("@/src/lib/db", () => ({ prisma: { ...mocks.tx, $transaction: mocks.transaction } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/src/lib/auth", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("@/src/lib/env", () => ({ getServerEnv: () => ({ BETTER_AUTH_URL: "https://hub.test" }) }));
vi.mock("@/src/lib/rate-limit", () => ({ consumeRateLimit: mocks.rate, RATE_LIMITS: { claim: {} } }));
vi.mock("./enabled", () => ({ isStoreImportEnabled: () => true }));
vi.mock("./links", () => ({ refreshStoreLink: mocks.refresh }));
vi.mock("./policy", () => ({ allowedSession: mocks.owner, publisherStoreContext: mocks.context }));

const { tx } = mocks;
const token = randomBytes(32).toString("base64url");
const tokenHash = createHash("sha256").update(token).digest("hex");
const liveId = randomUUID();
const projectId = "project";
const ownerId = "publisher";
const userId = "tester";
const privateLink = { status: "ACTIVE", isPublic: false, unlistedId: null };
const ctx = { stale: false, projectId, userId: ownerId, publisher: true, link: { liveId } };
const editor = ["session", projectId, "revision"] as const;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.transaction.mockImplementation(work => work(tx));
  mocks.owner.mockResolvedValue(ownerId);
  mocks.context.mockResolvedValue(ctx);
  mocks.refresh.mockResolvedValue(undefined);
  mocks.session.mockResolvedValue({ session: { id: "session" }, user: { id: userId } });
  tx.storeLink.findFirst.mockResolvedValue({ projectId });
  tx.session.findFirst.mockResolvedValue({ userId });
  tx.storeInvite.count.mockResolvedValue(0);
  tx.storeInvite.deleteMany.mockResolvedValue({ count: 1 });
  tx.storeInvite.findUnique.mockImplementation(({ where }) =>
    where.tokenHash === tokenHash ? { projectId, link: { ownerId, listingName: "Pilot", packageName: "test.pilot" } } : null);
  tx.storeInvite.updateMany.mockResolvedValue({ count: 1 });
});

describe("Private Store invitations", () => {
  it("only persists a digest, trims the private note and purges only unused expired links", async () => {
    const start = Date.now();
    const result = await createStoreInvite(...editor, "  QA  ");
    expect(isStoreInviteToken(result.token)).toBe(true);
    expect(Buffer.from(result.token, "base64url")).toHaveLength(32);
    const { data } = tx.storeInvite.create.mock.calls[0][0];
    expect(data).toEqual({ projectId, label: "QA", expiresAt: expect.any(Date),
      tokenHash: createHash("sha256").update(result.token).digest("hex") });
    expect(data.expiresAt.getTime()).toBeGreaterThanOrEqual(start + 7 * 86400_000);
    expect(data.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 7 * 86400_000);
    expect(tx.storeInvite.deleteMany).toHaveBeenCalledWith({
      where: { projectId, claimedBy: null, claimedAt: null, expiresAt: { lte: expect.any(Date) } },
    });
    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(mocks.owner).toHaveBeenCalledWith(tx, "session");
    expect(tx.storeLink.findFirst.mock.calls[0][0].where).toEqual({ projectId, ownerId, revision: "revision", ...privateLink });
  });

  it("bounds notes and the number of invitations per project", async () => {
    for (const note of [" ", "a".repeat(61), "x\0"]) await expect(createStoreInvite(...editor, note)).rejects.toThrow();
    tx.storeInvite.count.mockResolvedValue(100);
    await expect(createStoreInvite(...editor, "QA")).rejects.toMatchObject({ code: "STORE_INVITE_LIMIT" });
    expect(tx.storeInvite.create).not.toHaveBeenCalled();
  });

  it("rejects a changed revision and scopes revocation to the project even on a stale listing", async () => {
    const id = randomUUID();
    tx.storeLink.findFirst.mockResolvedValueOnce(null);
    await expect(revokeStoreInvite(...editor, id)).rejects.toMatchObject({ status: 409 });
    expect(tx.storeInvite.deleteMany).not.toHaveBeenCalled();
    mocks.context.mockResolvedValue({ stale: true, projectId });
    await revokeStoreInvite(...editor, id);
    expect(tx.storeInvite.deleteMany).toHaveBeenCalledWith({ where: { projectId, id } });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("checks the presented token and session before claiming as the tester, not the publisher", async () => {
    await expect(acceptStoreInvite("session", token)).resolves.toEqual({ liveId });
    expect(tx.session.findFirst.mock.calls[0][0].where).toMatchObject({
      id: "session", impersonatedBy: null, expiresAt: { gt: expect.any(Date) }, user: { isAnonymous: false },
    });
    expect(tx.storeInvite.findUnique.mock.calls[0][0].where).toEqual({
      tokenHash, link: {
        ...privateLink, ownerId: { not: userId },
        project: { deletedAt: null, betaSuspendedAt: null, owner: { builderProfile: { status: "ACTIVE" } } },
      },
      OR: [{ claimedBy: userId, claimedAt: { not: null } }, { claimedBy: null, claimedAt: null, expiresAt: { gt: expect.any(Date) } }],
    });
    expect(mocks.context).toHaveBeenCalledWith(tx, projectId, ownerId);
    expect(tx.storeInvite.updateMany).toHaveBeenCalledWith({
      where: { projectId, tokenHash, claimedBy: null, claimedAt: null, expiresAt: { gt: expect.any(Date) } },
      data: { claimedBy: userId, claimedAt: expect.any(Date) },
    });
  });

  it("reopens existing access without spending a second link, but never accepts another account's link", async () => {
    tx.storeInvite.findUnique.mockResolvedValueOnce({ projectId, link: { ownerId } }).mockResolvedValueOnce({ id: "prior" });
    await expect(acceptStoreInvite("session", token)).resolves.toEqual({ liveId });
    expect(tx.storeInvite.findUnique.mock.calls[1][0].where).toEqual({ projectId_claimedBy: { projectId, claimedBy: userId } });
    tx.storeInvite.findUnique.mockResolvedValueOnce(null);
    await expect(acceptStoreInvite("session", token)).rejects.toMatchObject({ status: 404 });
    expect(tx.storeInvite.findUnique).toHaveBeenCalledTimes(3);
    expect(tx.storeInvite.updateMany).not.toHaveBeenCalled();
  });

  it("does not grant access if the claim lost a race", async () => {
    tx.storeInvite.updateMany.mockResolvedValue({ count: 0 });
    await expect(acceptStoreInvite("session", token)).rejects.toMatchObject({ status: 404 });
  });

  it("rechecks the session, invitation and block after automatic verification", async () => {
    mocks.context.mockResolvedValueOnce({ stale: true, projectId });
    tx.testerAccess.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ revokedAt: new Date() });
    await expect(acceptStoreInvite("session", token)).rejects.toMatchObject({ status: 404 });
    expect(mocks.refresh).toHaveBeenCalledWith(projectId);
    expect(tx.session.findFirst).toHaveBeenCalledTimes(2);
    expect(tx.storeInvite.findUnique).toHaveBeenCalledTimes(2);
    expect(tx.storeInvite.updateMany).not.toHaveBeenCalled();
  });

  it("stops if the Store link was suspended during refresh", async () => {
    mocks.context.mockResolvedValueOnce({ stale: true, projectId }).mockResolvedValueOnce(null);
    await expect(acceptStoreInvite("session", token)).rejects.toMatchObject({ status: 404 });
    expect(mocks.context).toHaveBeenCalledTimes(2);
    expect(tx.storeInvite.updateMany).not.toHaveBeenCalled();
  });
});

describe("Invitation page", () => {
  async function render() {
    const children = await InvitePage({ params: Promise.resolve({ token }) });
    return renderToStaticMarkup(createElement(ThemeProvider, null, children));
  }

  it("offers only sign-in with a local return path to visitors and guests", async () => {
    mocks.session.mockResolvedValueOnce(null).mockResolvedValueOnce({ user: { isAnonymous: true } });
    for (const html of [await render(), await render()]) {
      expect(html).toContain('href="/sign-in?returnTo=' + encodeURIComponent("/live/invite/" + token) + '"');
      expect(html).not.toContain("Accept invitation");
    }
    expect(metadata.referrer).toBe("no-referrer");
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("requires an explicit click after sign-in", async () => {
    mocks.session.mockResolvedValueOnce({ session: { id: "session" }, user: { email: "tester@example.test", isAnonymous: false } });
    const html = await render();
    expect(html).toContain("Accept invitation");
    expect(html).toContain("tester@example.test");
    expect(html).toContain("Pilot");
    expect(html).toContain("test.pilot");
    expect(tx.storeInvite.updateMany).not.toHaveBeenCalled();
    expect(html).not.toContain(token);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("does not reveal app details when a signed-in user cannot claim the invitation", async () => {
    tx.storeInvite.findUnique.mockResolvedValueOnce(null);
    const html = await render();
    expect(html).toContain("Invitation unavailable");
    expect(html).not.toContain("Pilot");
    expect(html).not.toContain("Accept invitation");
  });
});

function post(body = { action: "accept" }, origin = "https://hub.test", value = token) {
  return POST(new Request("https://hub.test/api/live/invite/" + value, {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ token: value }) });
}

describe("Invitation POST", () => {
  it("rejects cross-origin, guest and invalid requests without claiming", async () => {
    expect((await post(undefined, "https://other.test")).status).toBe(403);
    mocks.session.mockResolvedValueOnce({ user: { isAnonymous: true } });
    expect((await post()).status).toBe(401);
    expect((await post({ action: "other" })).status).toBe(400);
    expect((await post(undefined, undefined, token + "=")).status).toBe(404);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("limits per account and protects success and error responses", async () => {
    const success = await post();
    expect(await success.json()).toEqual({ liveId });
    expect(mocks.rate).toHaveBeenCalledWith(expect.objectContaining({ userId, action: "live.invite.accept" }));
    mocks.rate.mockRejectedValueOnce(new Error(token));
    const failure = await post();
    expect(failure.status).toBe(500);
    expect(await failure.text()).not.toContain(token);
    for (const response of [success, failure]) {
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    }
  });
});
