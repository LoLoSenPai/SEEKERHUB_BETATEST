import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { reviewEnvironment, reviewPage } from "../fixtures/open-beta";

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

async function checkPage(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await fits(page);
  await page.screenshot({ path: test.info().outputPath(name + ".png"), fullPage: true, animations: "disabled" });
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect.soft(violations.map(v => [v.id, v.nodes.slice(0, 3).map(n => [n.target, n.failureSummary])]), name).toEqual([]);
}

test("public traffic drops cookies, arbitrary URL data and private paths", async ({ browser }) => {
  const { baseUrl } = reviewEnvironment();
  const contexts: BrowserContext[] = [];
  const errors: string[] = [];
  try {
    const page = await reviewPage(browser, contexts, errors);
    const externalStyles: string[] = [];
    page.on("request", r => {
      if (["font", "stylesheet"].includes(r.resourceType()) && new URL(r.url()).origin !== new URL(baseUrl).origin) {
        externalStyles.push(r.url());
      }
    });
    await page.context().addCookies([{ name: "test", value: "private-cookie", url: baseUrl }]);
    const sent = page.waitForResponse(baseUrl + "/api/traffic");
    await page.goto(baseUrl + "/?utm_source=discord&private=do-not-record");
    await page.locator('[data-traffic="explore"]:visible').first().click();
    await expect(page).toHaveURL(baseUrl + "/explore");
    const result = await sent;
    expect(result.status()).toBe(204);
    const headers = await result.request().allHeaders();
    expect(headers.cookie).toBeUndefined();
    expect(headers.referer).toBeUndefined();
    const events = result.request().postDataJSON();
    expect(events).toContainEqual(["home", "discord"]);
    expect(events).toContainEqual(["click-explore", "discord"]);
    expect(JSON.stringify(events)).not.toContain("do-not-record");
    expect(externalStyles).toEqual([]);
    await fits(page);
    const optedOut = await reviewPage(browser, contexts, errors);
    await optedOut.addInitScript(() => Object.defineProperty(navigator, "globalPrivacyControl", { value: true }));
    const requests: string[] = [];
    optedOut.on("request", r => { if (r.url().endsWith("/api/traffic")) requests.push(r.url()); });
    await optedOut.goto(baseUrl + "/?utm_source=x");
    await optedOut.locator('[data-traffic="explore"]:visible').first().click();
    await expect(optedOut).toHaveURL(baseUrl + "/explore");
    await optedOut.goto(baseUrl + "/contact");
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

test("mobile website feedback, moderator triage, private CSV and builder preferences", async ({ browser }) => {
  test.setTimeout(60_000);
  const { baseUrl, databaseUrl } = reviewEnvironment();
  expect(["re_ci_only", "re_local_disabled"]).toContain(process.env.RESEND_API_KEY);
  const contexts: BrowserContext[] = [];
  const errors: string[] = [];
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  const email = "launch-" + randomUUID() + "@example.test";
  const message = "Improve beta discovery on Android " + randomUUID();
  const password = "QA-" + randomUUID();
  let adminId: string | undefined;
  try {
    const page = await reviewPage(browser, contexts, errors);
    await page.goto(baseUrl + "/contact");
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    await page.getByText("Idea", { exact: true }).click();
    await page.getByLabel("Message", { exact: true }).fill(message);
    await checkPage(page, "contact-mobile");
    await page.getByRole("button", { name: "Send feedback" }).click();
    await expect(page.getByRole("status")).toContainText("Your feedback was sent");
    expect(await db.siteFeedback.findFirst({ where: { message } })).toMatchObject({
      category: "IDEA", userId: null, mayContact: false, resolvedAt: null,
    });
    const csv = baseUrl + "/admin/impact/export?days=7";
    const unauthorized = await page.request.get(csv, { maxRedirects: 0 });
    expect([303, 307]).toContain(unauthorized.status());
    expect(unauthorized.headers().location).toContain("/sign-in");
    expect(unauthorized.headers()["content-disposition"]).toBeUndefined();
    const admin = await db.user.create({ data: {
      email, emailVerified: true, name: "Community QA", builderProfile: { create: { isAdmin: true } },
    } });
    adminId = admin.id;
    await db.account.create({ data: {
      userId: admin.id, accountId: admin.id, providerId: "credential", password: await hashPassword(password),
    } });
    await page.goto(baseUrl + "/sign-in?method=password&returnTo=%2Fadmin%2Fsite-feedback");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(baseUrl + "/admin/site-feedback", { timeout: 20_000 });
    const item = page.getByRole("article").filter({ hasText: message });
    await expect(item.getByText("No email reply")).toBeVisible();
    await expect(item.locator('a[href^="mailto:"]')).toHaveCount(0);
    await checkPage(page, "moderation-mobile");
    await item.getByRole("button", { name: "Resolve" }).click();
    await expect(item).toHaveCount(0);
    await page.getByRole("combobox", { name: "Status" }).selectOption("resolved", { timeout: 5000 });
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(item.getByRole("button", { name: "Reopen" })).toBeVisible();
    await page.goto(baseUrl + "/admin/impact?days=7");
    await expect(page.getByRole("heading", { name: "Community impact" })).toBeVisible();
    await checkPage(page, "impact-mobile");
    const exported = await page.request.get(csv);
    expect(exported.status()).toBe(200);
    expect(exported.headers()["cache-control"]).toContain("no-store");
    expect(exported.headers()["content-disposition"]).toContain("7d.csv");
    const report = await exported.text();
    expect(report).toContain('"from_utc","as_of_utc"');
    for (const secret of [message, admin.id, email]) expect(report).not.toContain(secret);
    await page.setViewportSize({ width: 1440, height: 900 });
    await checkPage(page, "impact-desktop");
    await page.goto(baseUrl + "/builder/feedback");
    const toggle = page.getByRole("switch", { name: "Tester feedback emails" });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await page.reload();
    await expect(toggle).toBeChecked();
    expect(errors).toEqual([]);
  } finally {
    await Promise.allSettled(contexts.map(context => context.close()));
    await db.siteFeedback.deleteMany({ where: { message, userId: null } });
    if (adminId) {
      await db.auditLog.deleteMany({ where: { actorUserId: adminId } });
      await db.user.deleteMany({ where: { id: adminId, email } });
    }
    await db.$disconnect();
  }
});
