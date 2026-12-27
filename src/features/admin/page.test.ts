import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import AdminPage from "@/app/admin/page";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(), builders: vi.fn(), tasks: vi.fn(), audit: vi.fn(), pending: vi.fn(),
}));
vi.mock("@/src/lib/session", () => ({ requireAdminSession: mocks.admin }));
vi.mock("@/src/lib/db", () => ({
  prisma: {
    builderProfile: { findMany: mocks.builders },
    storageDeletionTask: { findMany: mocks.tasks },
    auditLog: { findMany: mocks.audit },
  },
}));
vi.mock("@/src/features/betas/policy", () => ({ openBetasEnabled: () => true }));
vi.mock("@/src/features/betas/admin-queries", () => ({ countPendingBetas: mocks.pending }));
vi.mock("@/src/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("@/src/features/admin/actions", () => ({
  updateBuilderQuotaAction: vi.fn(), setBuilderStatusAction: vi.fn(), purgeStorageTaskAction: vi.fn(),
}));

function builder(id: string, status = "ACTIVE") {
  return {
    id, userId: id, status, maxProjects: 4, maxStoredReleases: 20,
    maxApkBytes: 262144000n, maxStorageBytes: 1073741824n, usedStorageBytes: 0n, reservedStorageBytes: 0n,
    user: { name: id, email: id + "@example.test", _count: { ownedProjects: 2 } },
  };
}

async function render(params: Record<string, string | string[]> = {}) {
  return renderToStaticMarkup(await AdminPage({ searchParams: Promise.resolve(params) }));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockResolvedValue({ user: { id: "self" } });
  mocks.pending.mockResolvedValue(3);
  mocks.builders.mockResolvedValue([]);
  mocks.tasks.mockResolvedValue([]);
  mocks.audit.mockResolvedValue([]);
});

it("checks access before reading a list or pending review count", async () => {
  mocks.admin.mockRejectedValueOnce(new Error("denied"));
  await expect(render()).rejects.toThrow("denied");
  for (const read of [mocks.builders, mocks.tasks, mocks.audit, mocks.pending]) expect(read).not.toHaveBeenCalled();
});

it("filters before paging and keeps literal search terms across links without rendering the extra row", async () => {
  mocks.builders.mockResolvedValue(Array.from({ length: 13 }, (_, index) => builder("person" + index)));
  const html = await render({ page: "2", q: "  user_%+qa  " });
  const match = { contains: "user\\_\\%+qa", mode: "insensitive" };
  expect(mocks.builders).toHaveBeenCalledWith(expect.objectContaining({
    where: { user: { OR: [{ name: match }, { email: match }] } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }], skip: 12, take: 13,
  }));
  expect(mocks.tasks).not.toHaveBeenCalled();
  expect(mocks.audit).not.toHaveBeenCalled();
  expect(html).toContain("Beta review (3 pending)");
  expect(html.match(/<details /g)).toHaveLength(12);
  expect(html).not.toContain("person12");
  expect(html).toContain("page=1&amp;q=user_%25%2Bqa");
  expect(html).toContain("page=3&amp;q=user_%25%2Bqa");
});

it("bounds input, rejects ambiguous parameters and gives empty pages a way back", async () => {
  await render({ view: "constructor", page: "999999999", q: "x".repeat(150) });
  expect(mocks.builders.mock.calls[0][0].where.user.OR[0].name.contains).toHaveLength(120);
  expect(mocks.builders.mock.calls[0][0].skip).toBe(0);
  await render({ view: ["queue"], page: ["2", "3"], q: ["first", "second"] });
  expect(mocks.builders).toHaveBeenLastCalledWith(expect.objectContaining({ where: {}, skip: 0, take: 13 }));
  const html = await render({ page: "4", q: "missing" });
  expect(html).toContain("page=1&amp;q=missing");
  expect(html).not.toContain(">Next<");
});

it("keeps quota and access confirmation inside separate forms for the named builder", async () => {
  mocks.builders.mockResolvedValue([builder("studio")]);
  const html = await render();
  const [quota, access] = html.split("</summary>")[1].split("</details>")[0].match(/<form\b.*?<\/form>/g) ?? [];
  for (const form of [quota, access]) {
    expect(form).toContain('name="profileId" value="studio"');
    expect(form).toMatch(/type="checkbox"[^>]*required/);
    expect(form).toContain("studio@example.test");
  }
  expect(quota).toContain('name="maxApkMiB"');
  expect(quota).toContain('value="250"');
  expect(quota).toContain("Save quotas");
  expect(quota).not.toContain('name="status"');
  expect(access).toContain('name="status" value="SUSPENDED"');
  expect(access).toContain(">Suspend<");
  mocks.builders.mockResolvedValue([builder("self"), builder("blocked", "SUSPENDED")]);
  const other = await render();
  expect(other).not.toContain(">Suspend<");
  expect(other).toContain('name="status" value="ACTIVE"');
  expect(other).toContain(">Reactivate<");
});

it("keeps the irreversible warning and exact typed confirmation with the purge action", async () => {
  const task = { id: "file", resourceType: "Release", storageKey: "apk/key", scheduledFor: new Date(), status: "FAILED" };
  mocks.tasks.mockResolvedValue([task, { ...task, id: "busy", status: "PROCESSING" }]);
  const html = await render({ view: "queue" });
  expect(mocks.tasks).toHaveBeenCalledWith(expect.objectContaining({
    where: { status: { not: "COMPLETED" } }, skip: 0, take: 13,
  }));
  expect(mocks.builders).not.toHaveBeenCalled();
  expect(mocks.audit).not.toHaveBeenCalled();
  expect(html).toContain('name="taskId" value="file"');
  expect(html).not.toContain('name="taskId" value="busy"');
  expect(html).toMatch(/<form\b[^>]*>.*cannot be undone.*pattern="PURGE"[^>]*required.*Purge now.*<\/form>/);
});

it("only reads the selected audit page and does not carry a builder query into its links", async () => {
  mocks.audit.mockResolvedValue([{ id: "event", createdAt: new Date(), action: "builder.suspended", targetType: "BuilderProfile" }]);
  const html = await render({ view: "audit", page: "3", q: "unrelated" });
  expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
    skip: 24, take: 13, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  }));
  expect(mocks.builders).not.toHaveBeenCalled();
  expect(mocks.tasks).not.toHaveBeenCalled();
  expect(html).toContain("builder.suspended");
  expect(html).toContain("view=audit&amp;page=2");
  expect(html).not.toContain("unrelated");
});
