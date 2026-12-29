import { randomBytes, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";

test.use({ trace: "off" });

test("AI connections are scoped, revocable and cannot approve their own proposals", async ({ page, baseURL }, testInfo) => {
  test.setTimeout(90_000);
  const connectionString = process.env.DATABASE_URL;
  if (!baseURL || !connectionString || process.env.RUN_INTEGRATION_TESTS !== "true" ||
      !new URL(connectionString).pathname.includes("test") ||
      [baseURL, connectionString].some(url => !["127.0.0.1", "localhost"].includes(new URL(url).hostname))) {
    throw new Error("Local test environment required.");
  }
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const slug = randomUUID();
  const email = `ai-${slug}@example.test`;
  const password = randomUUID();
  const ip = randomBytes(2);
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${ip[0]}.${ip[1]}` });
  try {
    const owner = await db.user.create({ data: { name: "Studio", email, emailVerified: true, builderProfile: { create: {} } } });
    await db.account.create({ data: { userId: owner.id, accountId: owner.id, providerId: "credential", password: await hashPassword(password) } });
    const first = await db.appProject.create({ data: { slug, ownerId: owner.id, name: "Solar Pines" } });
    const other = await db.appProject.create({ data: { slug: "other-" + slug, ownerId: owner.id, name: "Other game" } });
    await page.goto("/sign-in?method=password&returnTo=/builder/ai");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Connect your AI" })).toBeVisible({ timeout: 20_000 });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`connections-${width}.png`), fullPage: true });
    }
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.getByLabel("Connection name").fill("My coding agent");
    await page.getByLabel("App access").selectOption(first.id);
    await page.getByText("Optional tools", { exact: false }).click();
    await page.getByLabel("Propose app creation and profile edits").check();
    await page.getByRole("button", { name: "Create token" }).click();
    const token = await page.getByLabel("Connection token").inputValue();
    const record = await db.aiConnection.findFirstOrThrow({ where: { userId: owner.id } });
    expect(record.tokenHash).not.toBe(token);
    const headers = { origin: baseURL, authorization: "Bearer " + token };
    const call = (tool: string, data = {}) => page.request.post("/api/ai/" + tool, { headers, data });
    const decide = "/api/builder/ai/decide";
    expect((await page.request.post("/api/ai/list_apps", { data: {} })).status()).toBe(401);
    expect((await (await call("list_apps")).json()).apps.map((app: { id: string }) => app.id)).toEqual([first.id]);
    expect((await call("get_feedback", { projectId: other.id })).status()).toBe(404);
    for (const tool of ["create_app", "start_upload", "upload_image", "get_feedback_screenshot", "publish_build", "request_retest"]) {
      expect((await call(tool, { projectId: first.id })).status(), tool).toBe(403);
    }
    const propose = (projectId: string) => call("update_listing", { projectId, name: "Solar Pines", description: "New description" });
    expect((await propose(other.id)).status()).toBe(403);
    const { actionId } = await (await propose(first.id)).json();
    const { fingerprint } = await db.aiAction.findUniqueOrThrow({ where: { id: actionId } });
    const data = { decision: "approve", actionId, fingerprint };
    expect((await page.request.post(decide, { headers, data })).status()).toBe(403);
    expect((await page.request.post(decide, { headers: { origin: "https://example.test" }, data })).status()).toBe(403);
    await db.appProject.update({ where: { id: first.id }, data: { description: "Changed in browser" } });
    expect((await page.request.post(decide, { headers: { origin: baseURL }, data })).status()).toBe(409);
    const next = await (await propose(first.id)).json();
    const fresh = await db.aiAction.findUniqueOrThrow({ where: { id: next.actionId } });
    const confirm = () => page.request.post(decide, { headers: { origin: baseURL }, data: {
      ...data, actionId: fresh.id, fingerprint: fresh.fingerprint,
    } });
    const attempts = await Promise.all([confirm(), confirm()]);
    expect(attempts.map(r => r.status()).sort()).toEqual([200, 409]);
    expect((await db.appProject.findUniqueOrThrow({ where: { id: first.id } })).description).toBe("New description");
    const pending = await (await propose(first.id)).json();
    await page.reload();
    await expect(page.getByLabel("Connection token")).toHaveCount(0);
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Revoke" }).click();
    await expect(page.getByText("No active tokens.", { exact: false })).toBeVisible();
    expect((await call("list_apps")).status()).toBe(401);
    expect((await db.aiAction.findUniqueOrThrow({ where: { id: pending.actionId } })).status).toBe("CANCELLED");
  } finally { await db.$disconnect(); }
});
