import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import AdminPage from "@/app/admin/site-feedback/page";
import ContactPage from "@/app/contact/page";
import { moderateSiteFeedback } from "./actions";

const mocks = vi.hoisted(() => ({
  session: vi.fn(), admin: vi.fn(), list: vi.fn(), users: vi.fn(),
  transaction: vi.fn(), update: vi.fn(), audit: vi.fn(), revalidate: vi.fn(),
}));
vi.mock("@/src/lib/session", () => ({ requireOptionalSession: mocks.session, requireAdminSession: mocks.admin }));
vi.mock("@/src/lib/db", () => ({
  prisma: {
    siteFeedback: { findMany: mocks.list }, user: { findMany: mocks.users }, $transaction: mocks.transaction,
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/src/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));

const id = "cm12345678901234567890123";
const account = { id: "author", email: "private+tag@example.test", emailVerified: true, isAnonymous: false };
const item = {
  id, message: "Please fix <script>bad()</script>", userId: account.id, mayContact: false,
  createdAt: new Date(), category: "BUG", resolvedAt: null,
};

async function admin(params: Record<string, string | string[]> = {}) {
  return renderToStaticMarkup(await AdminPage({ searchParams: Promise.resolve(params) }));
}

function moderate(action: string, target = id) {
  const form = new FormData();
  form.set("id", target);
  form.set("action", action);
  return moderateSiteFeedback("", form);
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockResolvedValue({ user: { id: "admin" } });
  mocks.list.mockResolvedValue([item]);
  mocks.users.mockResolvedValue([account]);
  mocks.transaction.mockImplementation(work => work({
    siteFeedback: { updateMany: mocks.update }, auditLog: { create: mocks.audit },
  }));
  mocks.update.mockResolvedValue({ count: 1 });
});

it("keeps visitor feedback separate from APK and abuse reporting and offers only verified opt-in", async () => {
  for (const user of [null, { ...account, isAnonymous: true }, { ...account, emailVerified: false }, account]) {
    mocks.session.mockResolvedValue(user && { user });
    const html = renderToStaticMarkup(await ContactPage());
    expect(html).toContain('href="/tester"');
    expect(html).toContain('href="/abuse"');
    expect(html).toContain("Never share passwords");
    expect(html).not.toContain(account.email);
    expect(html).not.toMatch(/type="(?:file|email)"/);
    expect(html.includes('name="mayContact"')).toBe(user === account);
    expect(html).not.toMatch(/type="checkbox"[^>]*checked/);
  }
});

it("checks admin access before reads and writes", async () => {
  mocks.admin.mockRejectedValue(new Error("denied"));
  await expect(admin()).rejects.toThrow("denied");
  await expect(moderate("resolve")).rejects.toThrow("denied");
  expect(mocks.list).not.toHaveBeenCalled();
  expect(mocks.transaction).not.toHaveBeenCalled();
});

it("defaults to open, ignores invalid filters, escapes text and never loads email without consent", async () => {
  const html = await admin({ page: "-1", status: "any", category: ["IDEA"] });
  expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ where: { resolvedAt: null }, skip: 0 }));
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("mailto:");
  expect(html).toContain("Resolve");
  expect(mocks.users).not.toHaveBeenCalled();
});

it("paginates deterministically and only contacts opted-in authors on the visible page", async () => {
  mocks.list.mockResolvedValue(Array.from({ length: 13 }, (_, index) => ({
    ...item, id: String(index), resolvedAt: new Date(), mayContact: index === 0 || index === 12,
    userId: index === 12 ? "hidden" : account.id,
  })));
  const html = await admin({ page: "2", status: "resolved", category: "BUG" });
  expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({
    where: { category: "BUG", resolvedAt: { not: null } }, skip: 12, take: 13,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  }));
  expect(mocks.users.mock.calls[0][0].where.id.in).toEqual([account.id]);
  expect(html.match(/<article /g)).toHaveLength(12);
  expect(html).toContain("Reopen");
  expect(html.match(/mailto:/g)).toHaveLength(1);
  expect(html).toContain("mailto:private%2Btag@example.test?subject=SeekerHub");
  expect(html).toContain("status=resolved&amp;page=3&amp;category=BUG");
  expect(html).toContain("status=resolved&amp;page=1&amp;category=BUG");
});

it("rechecks current email eligibility even for previously opted-in messages", async () => {
  mocks.list.mockResolvedValue([{ ...item, mayContact: true }]);
  for (const changes of [
    { isAnonymous: true }, { emailVerified: false }, { email: "wallet@seekerhub.local" },
    { email: "a@example.test?bcc=other@example.test" },
  ]) {
    mocks.users.mockResolvedValue([{ ...account, ...changes }]);
    expect(await admin()).not.toContain("mailto:");
  }
  mocks.list.mockResolvedValue([{ ...item, mayContact: true, userId: null }]);
  expect(await admin()).not.toContain("mailto:");
});

it.each(["resolve", "reopen"])("performs a guarded %s and audits only the transition", async action => {
  expect(await moderate(action)).toBe("");
  expect(mocks.update).toHaveBeenCalledWith({
    where: { id, resolvedAt: action === "resolve" ? null : { not: null } },
    data: { resolvedAt: action === "resolve" ? expect.any(Date) : null },
  });
  expect(mocks.audit).toHaveBeenCalledWith({
    data: {
      actorUserId: "admin", targetType: "SiteFeedback", targetId: id,
      action: action === "resolve" ? "site_feedback.resolved" : "site_feedback.reopened",
    },
  });
  expect(mocks.revalidate).toHaveBeenCalledWith("/admin/site-feedback");
});

it("rejects malformed or stale decisions and handles transaction errors without disclosing details", async () => {
  expect(await moderate("delete")).toContain("Invalid");
  expect(await moderate("resolve", "")).toContain("Invalid");
  expect(mocks.transaction).not.toHaveBeenCalled();
  mocks.update.mockResolvedValueOnce({ count: 0 });
  expect(await moderate("resolve")).toContain("Refresh");
  expect(mocks.audit).not.toHaveBeenCalled();
  mocks.audit.mockRejectedValueOnce(new Error("private info"));
  expect(await moderate("resolve")).toMatch(/^Could not update feedback/);
});
