import { randomBytes, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { expect, test as base, type Locator, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { dropFiles } from "../fixtures/drop-files";

// Run only when the coordinator provides an explicitly enabled disposable local DB.
function localEnvironment() {
  const databaseUrl = process.env.DATABASE_URL;
  const baseUrl = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000";
  if (process.env.RUN_INTEGRATION_TESTS !== "true" || !databaseUrl) throw new Error("Explicit local integration environment required.");
  const db = new URL(databaseUrl);
  const app = new URL(baseUrl);
  if (!["postgres:", "postgresql:"].includes(db.protocol) || !["localhost", "127.0.0.1"].includes(db.hostname) ||
      !db.pathname.toLowerCase().includes("test") || !["localhost", "127.0.0.1"].includes(app.hostname) || app.protocol !== "http:") {
    throw new Error("Submission tests require a disposable local test DB and app.");
  }
  return { databaseUrl, baseUrl: app.origin };
}

const test = base.extend<{ builder: { slug: string; releaseId: string; id: string; prisma: PrismaClient } }>({
  builder: async ({ page }, provide) => {
    const { databaseUrl, baseUrl } = localEnvironment();
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
    const id = randomUUID();
    const email = `transitions-${id}@example.test`;
    const password = `Transitions-${id}`;
    try {
      // Each fixture has its own real auth rate-limit bucket; never clear shared buckets.
      const octets = randomBytes(2);
      await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${octets[0]}.${octets[1]}` });
      const user = await prisma.user.create({ data: { name: "Transition builder", email, emailVerified: true, builderProfile: { create: { maxProjects: 10 } } } });
      await prisma.account.create({ data: { userId: user.id, accountId: user.id, providerId: "credential", password: await hashPassword(password) } });
      const project = await prisma.appProject.create({ data: { ownerId: user.id, name: "Transition project", slug: `transitions-${id}` } });
      const release = await prisma.release.create({ data: { projectId: project.id, createdById: user.id, status: "DRAFT", versionName: "1.0", versionCode: 1, changelog: "Draft release" } });
      await page.goto(`${baseUrl}/sign-in?method=password&returnTo=${encodeURIComponent(`/builder/apps/${project.slug}`)}`);
      await page.getByLabel("Email", { exact: true }).fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page).toHaveURL(`${baseUrl}/builder/apps/${project.slug}`);
      await provide({ slug: project.slug, releaseId: release.id, id, prisma });
    } finally {
      await prisma.$disconnect();
    }
  },
});

async function duplicateSubmit(form: Locator) {
  await form.evaluate((element) => {
    element.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    element.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  // Let unexpected duplicate requests reach the route counters before asserting.
  await form.page().waitForTimeout(200);
}

test("the project and version links share one workspace, including after switching tabs", async ({ page, builder }, info) => {
  const { baseUrl } = localEnvironment();
  const base = `/builder/apps/${builder.slug}`;
  const latest = await builder.prisma.release.update({ where: { id: builder.releaseId }, data: {
    status: "PUBLISHED", versionName: "0.7.1", versionCode: 10, changelog: "- [ ] Menu consistency\n- [ ] Wallet connection",
    accessPolicy: { create: { requireInviteAcceptance: true } },
  } });
  const older = await builder.prisma.release.create({ data: {
    projectId: latest.projectId, createdById: latest.createdById,
    versionName: "0.4.1", versionCode: 4, publishedAt: new Date(latest.publishedAt.getTime() - 60_000),
    changelog: "Check the earlier version", accessPolicy: { create: { requireLinkedWallet: true } },
  } });

  const tabs = page.getByRole("navigation", { name: "Project navigation" });
  const tab = (name: string) => tabs.getByRole("link", { name, exact: true });
  const change = page.getByRole("button", { name: "Change visibility", exact: true });
  const versions = page.getByRole("navigation", { name: "Build versions" });
  const scope = page.locator("select[name=releaseId]");
  await page.evaluate(() => localStorage.setItem("seekerhub-theme", "dark"));
  await page.setViewportSize({ width: 1487, height: 1058 });
  await page.goto(baseUrl + base + "#releases");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("heading", { name: "Transition project", level: 1 })).toBeInViewport();
  await expect(page.getByRole("heading", { name: "Build 0.7.1" })).toBeVisible();
  await expect(page.getByText("Menu consistency", { exact: true })).toBeVisible();
  await expect(change).toBeInViewport();
  await expect(page.getByRole("navigation", { name: "Workspace", exact: true }).getByRole("link", { name: "Explore" })).toHaveAttribute("href", "/explore");
  await expect(tab("Builds")).toHaveAttribute("aria-current", "page");
  await page.screenshot({ path: info.outputPath("builds-desktop.png") });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await versions.getByRole("link", { name: /0\.4\.1/ }).click();
  await expect(change).toHaveAttribute("aria-description", "Build 0.4.1");
  await tab("Invite links").click();
  await expect(scope).toHaveValue(older.id);
  await page.getByLabel("Internal label", { exact: true }).fill("Studio QA");
  await scope.selectOption(latest.id);
  await expect(tab("Builds")).toHaveAttribute("href", base + "/releases/" + latest.id);
  await scope.selectOption(older.id);
  await expect(page.getByLabel("Internal label", { exact: true })).toHaveValue("Studio QA");
  for (const name of ["Testers", "App profile", "Feedback", "Builds"]) {
    await tab(name).click();
    await expect(tab(name)).toHaveAttribute("aria-current", "page");
    await expect(tab("Builds")).toHaveAttribute("href", base + "/releases/" + older.id);
  }
  await expect(page.getByRole("heading", { name: "Build 0.4.1" })).toBeVisible();
  await expect(change).toHaveAttribute("aria-description", "Build 0.4.1");
  await page.getByRole("button", { name: "Preview as tester" }).click();
  const preview = page.getByRole("dialog", { name: "Tester preview" });
  await expect(preview).toContainText("Check the earlier version");
  await expect(preview.getByRole("link", { name: /Download/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Preview as tester" })).toBeFocused();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect(change).toBeInViewport({ ratio: 1 });
    const bottomNav = page.getByRole("navigation", { name: "Mobile workspace" });
    expect(await change.evaluate(el => el.getBoundingClientRect().bottom))
      .toBeLessThanOrEqual(await bottomNav.evaluate(el => el.getBoundingClientRect().top));
    expect(await tabs.evaluate(nav => nav.clientHeight)).toBeLessThan(62);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`builds-${width}.png`) });
  }
  await change.click();
  const dialog = page.getByRole("dialog", { name: "Visibility for build 0.4.1" });
  await dialog.getByRole("radio", { name: "Public", exact: true }).check();
  await expect(dialog.getByText(/Testers with a linked Solana wallet/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Submit for review" })).toBeDisabled();
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("builds-visibility.png") });
  expect((await new AxeBuilder({ page }).include("dialog[open]").analyze()).violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(change).toBeFocused();
  await page.getByRole("combobox", { name: "Version" }).selectOption(base + "/releases/" + latest.id);
  await expect(change).toHaveAttribute("aria-description", "Build 0.7.1");
  await page.goto(baseUrl + base + "/invites?releaseId=missing");
  await expect(page.getByText(/This build is unavailable/)).toBeVisible();
  await expect(scope).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create share link" })).toHaveCount(0);
  await expect(tab("Builds")).toHaveAttribute("href", base);
  await tab("Builds").click();
  await expect(change).toHaveAttribute("aria-description", "Build 0.7.1");
});

async function holdNavigation(page: Page, pathname: string) {
  let release!: () => void;
  let arrived!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const requested = new Promise<void>((resolve) => { arrived = resolve; });
  await page.route((url) => url.pathname === pathname, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    arrived();
    await gate;
    await route.continue();
  });
  return { requested, release };
}

test("project create preserves values and lock through navigation; failure permits retry; save stays editable", async ({ page, builder }) => {
  await page.getByRole("navigation", { name: "Workspace", exact: true }).getByRole("link", { name: "My apps" }).click();
  await page.getByRole("link", { name: "New app", exact: true }).click();
  // The previous project page also has App name/Description: wait for the create form.
  await expect(page.getByRole("heading", { name: "Create app project", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create project", exact: true })).toBeVisible();
  const name = `created-${builder.id}`;
  await page.getByLabel("App name").fill(name);
  await page.getByLabel("Description", { exact: true }).fill("Keep submitted description");
  let requests = 0;
  await page.route("**/builder/apps/new", async (route) => {
    if (!route.request().headers()["next-action"]) return route.continue();
    requests++;
    if (requests === 1) return route.abort("failed");
    await route.continue();
  });
  const form = page.getByLabel("App name").locator("xpath=ancestor::form");
  await duplicateSubmit(form);
  await expect(page.getByRole("alert").filter({ hasText: "Unable to save" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create project", exact: true })).toBeEnabled();
  await expect(page.getByLabel("App name")).toHaveValue(name);
  const destination = `/builder/apps/${name}`;
  const navigation = await holdNavigation(page, destination);
  try {
    await duplicateSubmit(form);
    await expect.poll(() => requests, { message: "Project retry must issue exactly one additional action" }).toBe(2);
    await expect(page.getByRole("alert").filter({ hasText: "Unable to save" })).toHaveCount(0);
    await navigation.requested;
    // Keep the old page mounted beyond the reported one-second re-enable window.
    await page.waitForTimeout(1200);
    await expect(page.getByRole("button", { name: "Creating project..." })).toBeDisabled();
    await expect(page.getByLabel("App name")).toHaveValue(name);
    await expect(page.getByLabel("Description", { exact: true })).toHaveValue("Keep submitted description");
    await duplicateSubmit(form);
    expect(requests).toBe(2);
    expect(await builder.prisma.appProject.count({ where: { name } })).toBe(1);
  } finally { navigation.release(); }
  await expect(page).toHaveURL(new RegExp(`${destination}$`));
  await page.getByRole("link", { name: "App profile", exact: true }).click();
  await page.getByLabel("App name").fill("Edited name");
  await page.getByRole("button", { name: "Save project", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Project saved." })).toBeVisible();
  await expect(page.getByLabel("App name")).toHaveValue("Edited name");
  await expect(page.getByLabel("App name")).toBeEditable();
  await page.getByLabel("App name").fill("Another edit");
  await expect(page.getByText("Project saved.", { exact: true })).toHaveCount(0);
});

test("APK finalize error retries the saved upload; success stays locked until destination", async ({ page, builder }) => {
  await page.getByRole("link", { name: "Upload build", exact: true }).click();
  let reservations = 0;
  let finalizations = 0;
  await page.route("**/api/uploads/releases", async (route) => {
    reservations++;
    await route.fulfill({ json: { sessionId: "transition-session", uploadUrl: `${new URL(page.url()).origin}/api/transition-upload-put` } });
  });
  await page.route("**/api/transition-upload-put", (route) => route.fulfill({ status: 200, body: "" }));
  await page.route("**/api/uploads/releases/transition-session/finalize", async (route) => {
    finalizations++;
    await route.fulfill(finalizations === 1 ? { status: 503, json: { error: "Retry saved APK" } } : { json: { releaseId: builder.releaseId } });
  });
  const apk = { name: "transition.apk", mimeType: "application/vnd.android.package-archive", buffer: Buffer.from("mocked APK") };
  const picker = page.getByText("Choose a signed Android APK", { exact: true });
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await dropFiles(page.getByRole("heading", { name: "Choose your build" }), [apk], false);
  await expect(next).toBeDisabled();
  await dropFiles(picker, [{ ...apk, name: "bundle.aab" }]);
  await expect(page.getByRole("alert").filter({ hasText: "non-empty .apk" })).toBeVisible();
  await expect(next).toBeDisabled();
  await dropFiles(picker, [apk, { ...apk, name: "other.apk" }]);
  await expect(page.getByText("Choose one APK at a time.")).toBeVisible();
  await expect(next).toBeDisabled();
  await dropFiles(picker, [apk]);
  await expect(page.getByLabel("Choose a signed Android APK")).toHaveValue(/transition\.apk$/);
  await expect(next).toBeEnabled();
  expect(reservations).toBe(0);
  await next.click();
  await page.getByLabel("What to test", { exact: true }).fill("Save your first note");
  await next.click();
  await next.click();
  expect(reservations).toBe(0);
  let publications = 0;
  const destination = `/builder/apps/${builder.slug}/releases/${builder.releaseId}`;
  await page.route(`**/api/releases/${builder.releaseId}/publish`, async route => {
    publications++;
    await route.fulfill({ json: { redirectTo: destination } });
  });
  const button = page.getByRole("button", { name: "Upload and publish" });
  await button.evaluate(element => { (element as HTMLButtonElement).click(); (element as HTMLButtonElement).click(); });
  await expect(page.getByRole("alert").filter({ hasText: "Retry saved APK" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry APK validation" })).toBeEnabled();
  const navigation = await holdNavigation(page, destination);
  try {
    await page.getByRole("button", { name: "Retry APK validation" }).evaluate(element => { (element as HTMLButtonElement).click(); (element as HTMLButtonElement).click(); });
    await expect.poll(() => finalizations, { message: "APK retry must finalize the saved session once" }).toBe(2);
    await expect(page.getByRole("alert").filter({ hasText: "Retry saved APK" })).toHaveCount(0);
    await navigation.requested;
    await page.waitForTimeout(1200);
    await expect(page.getByRole("button", { name: "Publishing..." })).toBeDisabled();
    await expect(page.getByLabel("Choose a signed Android APK")).toBeDisabled();
    await expect(page.getByRole("region", { name: "Review before publication" })).toContainText("transition.apk");
    await page.getByRole("button", { name: "Publishing..." }).evaluate(element => (element as HTMLButtonElement).click());
    expect(publications).toBe(1);
    expect(reservations).toBe(1);
    expect(finalizations).toBe(2);
  } finally { navigation.release(); }
  await expect(page.getByText("Prepare your release", { exact: true })).toBeVisible();
});

test("a trashed version can retry the same APK or switch files without losing the notes", async ({ page, builder }) => {
  await page.getByRole("link", { name: "Upload build", exact: true }).click();
  let reservations = 0;
  let puts = 0;
  let validations = 0;
  await page.route("**/api/uploads/releases", async route => {
    reservations++;
    await route.fulfill({ json: { sessionId: "duplicate", uploadUrl: new URL("/api/upload-test", page.url()).href } });
  });
  await page.route("**/api/upload-test", async route => {
    puts++;
    await route.fulfill({ status: 200, body: "" });
  });
  await page.route("**/api/uploads/releases/duplicate/finalize", async route => {
    const code = ++validations === 1 ? "VERSION_CODE_IN_TRASH" : "VERSION_CODE_IN_USE";
    await route.fulfill({ status: 409, json: { code, error: "Android versionCode 200 is in use." } });
  });
  const apk = { name: "first.apk", mimeType: "application/vnd.android.package-archive", buffer: Buffer.from("APK") };
  const file = page.getByLabel("Choose a signed Android APK");
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await file.setInputFiles(apk);
  await next.click();
  const notes = page.getByLabel("What to test", { exact: true });
  await notes.fill("Reach level 10");
  await next.click();
  await next.click();
  await page.getByRole("button", { name: "Upload and publish" }).click();
  const alert = page.getByRole("alert").filter({ hasText: "versionCode 200" });
  await expect(alert.getByRole("link", { name: /Open Trash/ })).toHaveAttribute("href", "/builder/trash");
  const retry = page.getByRole("button", { name: "Retry APK validation" });
  await retry.click();
  await expect(alert.getByRole("link", { name: /Open Builds/ })).toHaveAttribute("href", "/builder/apps/" + builder.slug);
  await expect(retry).toHaveCount(0);
  await page.getByRole("button", { name: "Choose another APK" }).click();
  await expect(file).toHaveValue("");
  await expect(next).toBeDisabled();
  await file.setInputFiles({ ...apk, name: "replacement.apk" });
  await next.click();
  await expect(notes).toHaveValue("Reach level 10");
  expect({ reservations, puts, validations }).toEqual({ reservations: 1, puts: 1, validations: 2 });
});

test("publish failure retains review and permits retry; success holds controls through navigation", async ({ page, builder }) => {
  await page.locator(`a[href="/builder/apps/${builder.slug}/releases/${builder.releaseId}"]`).click();
  await page.getByLabel(/What should testers try/).fill("Retain these submitted notes");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  let publications = 0;
  const destination = `/builder/apps/${builder.slug}`;
  await page.route(`**/api/releases/${builder.releaseId}/publish`, async (route) => {
    publications++;
    expect(route.request().postDataJSON().changelog).toBe("Retain these submitted notes");
    await route.fulfill(publications === 1 ? { status: 503, json: { error: "Please retry publication" } } : { json: { redirectTo: destination } });
  });
  const form = page.locator("form").filter({ has: page.locator('textarea[name="changelog"]') });
  await duplicateSubmit(form);
  await expect(page.getByRole("alert").filter({ hasText: "Please retry publication" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish and create link", exact: true })).toBeEnabled();
  await expect(page.getByRole("region", { name: "Review before publication" }).getByText("Retain these submitted notes", { exact: true })).toBeVisible();
  const navigation = await holdNavigation(page, destination);
  try {
    await duplicateSubmit(form);
    await expect.poll(() => publications, { message: "Publication retry must issue one additional request" }).toBe(2);
    await expect(page.getByRole("alert").filter({ hasText: "Please retry publication" })).toHaveCount(0);
    await navigation.requested;
    await page.waitForTimeout(1200);
    await expect(page.getByRole("button", { name: "Publishing...", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Back", exact: true })).toBeDisabled();
    await duplicateSubmit(form);
    expect(publications).toBe(2);
  } finally { navigation.release(); }
  await expect(page).toHaveURL(new RegExp(`${destination}$`));
});

test("builder email sign-in preserves values and synchronous lock after success; error permits retry", async ({ page }) => {
  const { baseUrl } = localEnvironment();
  await page.goto(`${baseUrl}/sign-in?method=password&returnTo=%2Fbuilder%2Fapps%2Fnew`);
  let attempts = 0;
  await page.route("**/api/auth/sign-in/email", async (route) => {
    attempts++;
    await route.fulfill(attempts === 1 ? { status: 401, json: { message: "Invalid credentials" } } : { json: { user: { id: "mock-builder", email: "transitions@example.test" }, token: "mock-token", redirect: false } });
  });
  await page.getByLabel("Email", { exact: true }).fill("transitions@example.test");
  await page.getByLabel("Password", { exact: true }).fill("transition-password");
  const form = page.getByLabel("Email", { exact: true }).locator("xpath=ancestor::form");
  await duplicateSubmit(form);
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeEnabled();
  const navigation = await holdNavigation(page, "/builder/apps/new");
  try {
    await duplicateSubmit(form);
    await navigation.requested;
    await page.waitForTimeout(1200);
    await expect(page.getByRole("button", { name: "Signing in...", exact: true })).toBeDisabled();
    await expect(page.getByLabel("Email", { exact: true })).toHaveValue("transitions@example.test");
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue("transition-password");
    await duplicateSubmit(form);
    expect(attempts).toBe(2);
  } finally { navigation.release(); }
});
