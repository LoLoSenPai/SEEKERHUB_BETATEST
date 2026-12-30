import bs58 from "bs58";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import AdminPage from "@/app/admin/page";
import StoreImportsPage from "@/app/admin/store-imports/page";
import { AppError } from "@/src/lib/errors";
import { declineStoreLink } from "./admin";
import { reviewStoreImport } from "./admin-actions";

const m = vi.hoisted(() => ({
  enabled: vi.fn(), admin: vi.fn(), allowed: vi.fn(), transaction: vi.fn(), rows: vi.fn(),
  versions: vi.fn(), pending: vi.fn(), approve: vi.fn(), update: vi.fn(), invalidate: vi.fn(),
  txAudit: vi.fn(), revalidate: vi.fn(),
}));
vi.mock("./enabled", () => ({ isStoreImportEnabled: m.enabled }));
vi.mock("./policy", () => ({ allowedSession: m.allowed }));
vi.mock("./links", () => ({ approveStoreLink: m.approve }));
vi.mock("@/src/lib/session", () => ({ requireAdminSession: m.admin }));
vi.mock("@/src/lib/db", () => ({ prisma: {
  $transaction: m.transaction, storeLink: { findUnique: m.pending },
  builderProfile: { findMany: async () => [] },
} }));
vi.mock("@/src/lib/env", () => ({ getServerEnv: () => ({}) }));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidate }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not found"); } }));
vi.mock("@/src/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("@/src/features/betas/policy", () => ({ openBetasEnabled: () => false }));
vi.mock("@/src/features/betas/admin-queries", () => ({ countPendingBetas: vi.fn() }));
vi.mock("@/src/features/admin/actions", () => ({
  updateBuilderQuotaAction: vi.fn(), setBuilderStatusAction: vi.fn(), purgeStorageTaskAction: vi.fn(),
}));

const tx = {
  storeLink: { findMany: m.rows, updateMany: m.update }, storeVersion: { findMany: m.versions },
  storeLinkChallenge: { deleteMany: m.invalidate }, auditLog: { create: m.txAudit },
};
const projectId = "c" + "1".repeat(24);
const revision = "11111111-2222-4333-8444-555555555555";
const mint = (byte: number) => bs58.encode(new Uint8Array(32).fill(byte));
const link = {
  projectId, revision, ownerId: "publisher", packageName: "test.example.synthetic", versionCode: 7,
  appMint: mint(1), wallet: mint(2), authority: "collection_authority", checkedAt: new Date(0),
  project: { androidPackageName: null, approvedSignerSha256: null },
};
const version = {
  projectId, versionCode: 7, versionName: "1.2.3", listingMint: mint(3),
  certificateSha256: "a".repeat(64), apkSha256: "b".repeat(64),
};
const checks = ["mintVerified"];

function form(decision = "approve") {
  const data = new FormData();
  for (const [key, value] of Object.entries({ projectId, revision, decision, adminSessionId: "forged", sessionId: "forged" })) {
    data.set(key, value);
  }
  for (const key of decision === "approve" ? checks : ["confirmDecline"]) data.set(key, "yes");
  return data;
}

const submit = (data: FormData) => reviewStoreImport({ error: false, message: "" }, data);
const render = async () => renderToStaticMarkup(await StoreImportsPage({ searchParams: Promise.resolve({}) }));

beforeEach(() => {
  vi.resetAllMocks();
  m.enabled.mockReturnValue(true);
  m.admin.mockResolvedValue({ session: { id: "signed-session" }, user: { id: "reviewer" } });
  m.allowed.mockResolvedValue("reviewer");
  m.transaction.mockImplementation(work => work(tx));
  m.rows.mockResolvedValue([link]);
  m.versions.mockResolvedValue([version]);
  m.pending.mockResolvedValue({ projectId });
  m.approve.mockResolvedValue({ status: "ACTIVE", reason: null });
  m.update.mockResolvedValue({ count: 1 });
});

it("hides disabled navigation and rejects the route and both direct actions before any Store read", async () => {
  expect(renderToStaticMarkup(await AdminPage())).toContain('href="/admin/store-imports"');
  m.enabled.mockReturnValue(false);
  expect(renderToStaticMarkup(await AdminPage())).not.toContain("/admin/store-imports");
  await expect(render()).rejects.toThrow("not found");
  for (const decision of ["approve", "decline"]) await expect(submit(form(decision))).rejects.toThrow("not found");
  await expect(declineStoreLink("signed-session", projectId, revision)).rejects.toMatchObject({ code: "STORE_DISABLED" });
  expect(m.transaction).not.toHaveBeenCalled();
  expect(m.pending).not.toHaveBeenCalled();
  expect(m.approve).not.toHaveBeenCalled();
});

it("requires admin on each entry point and rechecks the signed session inside reads and declines", async () => {
  m.admin.mockRejectedValue(new Error("denied"));
  await expect(render()).rejects.toThrow("denied");
  for (const decision of ["approve", "decline"]) await expect(submit(form(decision))).rejects.toThrow("denied");
  expect(m.transaction).not.toHaveBeenCalled();
  expect(m.pending).not.toHaveBeenCalled();
  m.admin.mockResolvedValue({ session: { id: "signed-session" } });
  m.allowed.mockRejectedValue(new Error("expired"));
  await expect(render()).rejects.toThrow("expired");
  expect((await submit(form("decline"))).error).toBe(true);
  expect(m.allowed).toHaveBeenCalledWith(tx, "signed-session", true);
  expect(m.rows).not.toHaveBeenCalled();
  expect(m.update).not.toHaveBeenCalled();
});

it("renders only the pending version, with explorer-only links and no session, media or download", async () => {
  m.versions.mockResolvedValue([{ ...version, versionCode: 9, versionName: "wrong-version" }, version]);
  const html = await render();
  expect(m.allowed).toHaveBeenCalledWith(tx, "signed-session", true);
  expect(m.rows).toHaveBeenCalledWith(expect.objectContaining({
    where: { status: "PENDING", ownerId: { not: "reviewer" } }, skip: 0, take: 9,
  }));
  expect(m.versions).toHaveBeenCalledWith(expect.objectContaining({ where: { OR: [{ projectId, versionCode: 7 }] } }));
  for (const value of [link.packageName, projectId, revision, link.ownerId, link.authority, version.versionName,
    version.certificateSha256, version.apkSha256, "Approve for feedback only", "Decline import", "public beta"]) {
    expect(html).toContain(value);
  }
  expect(html.match(/href="https?:[^"]+"/g)?.sort()).toEqual([link.appMint, link.wallet, version.listingMint]
    .map(key => `href="https://explorer.solana.com/address/${key}"`).sort());
  expect(html).not.toMatch(/<img|\.apk\b|signed-session|wrong-version/i);
  expect(m.approve).not.toHaveBeenCalled();
  expect(m.update).not.toHaveBeenCalled();
});

it("withholds approval when the reviewed version is missing or an address is not valid", async () => {
  m.versions.mockResolvedValueOnce([]);
  expect(await render()).not.toContain("Approve for feedback only");
  m.rows.mockResolvedValue([{ ...link, appMint: "https://invalid.example/" }]);
  const html = await render();
  expect(html).not.toMatch(/invalid\.example|Approve for feedback only/);
  expect(html).toContain("Decline import");
});

it("rejects missing checks, ambiguous targets and invalid decisions on the server", async () => {
  for (const field of [...checks, "confirmDecline", "projectId", "revision"]) {
    const data = form(field === "confirmDecline" ? "decline" : "approve");
    data.delete(field);
    expect((await submit(data)).error).toBe(true);
  }
  const duplicate = form();
  duplicate.append("revision", revision);
  expect((await submit(duplicate)).error).toBe(true);
  expect((await submit(form("anything"))).error).toBe(true);
  expect(m.approve).not.toHaveBeenCalled();
  expect(m.transaction).not.toHaveBeenCalled();
});

it("approves only another publisher's exact request using the signed session", async () => {
  m.pending.mockResolvedValueOnce(null);
  expect((await submit(form())).error).toBe(true);
  expect(m.approve).not.toHaveBeenCalled();
  expect((await submit(form())).error).toBe(false);
  expect(m.pending).toHaveBeenCalledWith(expect.objectContaining({
    where: { projectId, revision, status: "PENDING", ownerId: { not: "reviewer" } },
  }));
  expect(m.approve).toHaveBeenCalledWith("signed-session", projectId, revision);
  expect(m.revalidate).toHaveBeenCalledWith("/admin/store-imports");
});

it("does not claim approval on suspension, conflict or upstream failure", async () => {
  m.approve.mockResolvedValueOnce({ status: "SUSPENDED", reason: "NOT_AUTHORITY" });
  expect((await submit(form())).message).toContain("suspended");
  for (const code of ["STORE_CONFLICT", "STORE_UNAVAILABLE"]) {
    m.approve.mockRejectedValueOnce(new AppError("private detail", 409, code));
    const result = await submit(form());
    expect(result.error).toBe(true);
    expect(result.message).not.toContain("private detail");
  }
});

it("refreshes the queue and asks for a new review instead of reporting approval or suspension", async () => {
  m.approve.mockResolvedValueOnce({ status: "PENDING", packageName: link.packageName });
  const result = await submit(form());
  expect(result.error).toBe(true);
  expect(result.message).toContain(link.packageName);
  expect(result.message).toMatch(/still pending.*check the updated link/i);
  expect(m.revalidate).toHaveBeenCalledWith("/admin/store-imports");
  expect(m.approve).toHaveBeenCalledTimes(1);
});

it("declines once, rotates the revision, clears challenges and audits in the same transaction", async () => {
  expect((await submit(form("decline"))).error).toBe(false);
  expect(m.transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
  expect(m.allowed).toHaveBeenCalledWith(tx, "signed-session", true);
  expect(m.update).toHaveBeenCalledWith({
    where: { projectId, revision, status: "PENDING", ownerId: { not: "reviewer" } },
    data: { status: "REVOKED", reason: "DECLINED", revision: expect.stringMatching(/^[\da-f-]{14}4[\da-f-]{21}$/) },
  });
  expect(m.update.mock.calls[0][0].data.revision).not.toBe(revision);
  expect(m.invalidate).toHaveBeenCalledWith({ where: { projectId } });
  expect(m.txAudit).toHaveBeenCalledWith({ data: {
    actorUserId: "reviewer", action: "store.link.declined", targetType: "AppProject", targetId: projectId,
    metadataJson: { revision },
  } });
  expect(m.approve).not.toHaveBeenCalled();
});

it("does not touch a replacement request or its challenges on a stale decline", async () => {
  m.update.mockResolvedValue({ count: 0 });
  expect((await submit(form("decline"))).message).toContain("changed");
  expect(m.invalidate).not.toHaveBeenCalled();
  expect(m.txAudit).not.toHaveBeenCalled();
});

it("propagates a failed decline audit out of the transaction", async () => {
  m.txAudit.mockRejectedValueOnce(new Error("audit failure"));
  await expect(declineStoreLink("signed-session", projectId, revision)).rejects.toThrow("audit failure");
});
