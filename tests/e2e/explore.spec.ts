import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type BetaCategory, type ProjectMediaKind } from "@prisma/client";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import sharp from "sharp";
import { reviewEnvironment, reviewPage, reviewStorage } from "../fixtures/open-beta";

test("moderators control Explore, visitors browse before joining and reports stop distribution", async ({ browser }, testInfo) => {
  test.setTimeout(155_000);
  const { databaseUrl, baseUrl, bucket, storageOrigin } = reviewEnvironment();
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  const storage = reviewStorage();
  const run = randomUUID().replaceAll("-", "");
  const keys: string[] = [];
  const users: string[] = [];
  const projects: string[] = [];
  const contexts: BrowserContext[] = [];
  const errors: string[] = [];
  const packagePrefix = "com.seekerhub.e2e.t" + run;
  const password = "Local-" + run;
  let ownerId: string;

  async function person(admin: boolean) {
    const email = (admin ? "reviewer" : "publisher") + run + "@example.test";
    const user = await db.user.create({ data: {
      name: admin ? "Review team" : "Beta studio", email, emailVerified: true,
      builderProfile: { create: { isAdmin: admin, maxProjects: 8 } },
    } });
    users.push(user.id);
    await db.account.create({ data: {
      userId: user.id, accountId: user.id, providerId: "credential", password: await hashPassword(password),
    } });
    return user;
  }
  async function sampleMedia(projectId: string, kind: ProjectMediaKind, image: string, position: number) {
    const id = randomUUID();
    const [width, height] = kind === "ICON" ? [256, 256] : kind === "BANNER" ? [1200, 600] : [360, 720];
    const Body = await sharp("public/images/" + image).resize(width, height).webp().toBuffer();
    const Key = "projects/" + projectId + "/media/" + id + ".webp";
    keys.push(Key);
    await storage.send(new PutObjectCommand({ Bucket: bucket, Key, Body, ContentType: "image/webp" }));
    await db.projectMedia.create({ data: {
      id, kind, status: "READY", projectId, storageKey: Key, position, width, height, fileSizeBytes: Body.length,
      expiresAt: new Date(Date.now() + 3600000), readyAt: new Date(),
    } });
    return id;
  }
  async function sample(name: string, publisherName: string, category: BetaCategory, description: string,
    options: { pending?: boolean; unlisted?: boolean; banner?: string; access?: "WALLET" | "SGT" } = {}) {
    const slug = "explore-" + run + "-" + projects.length;
    const project = await db.appProject.create({ data: {
      slug, name: "Unreviewed edit", description: "Never expose this edit", ownerId,
      androidPackageName: packagePrefix + ".app" + projects.length,
    } });
    projects.push(project.id);
    const mediaIds: string[] = [];
    if (options.banner) {
      mediaIds.push(await sampleMedia(project.id, "BANNER", options.banner, 0));
      mediaIds.push(await sampleMedia(project.id, "ICON", options.banner, 0));
    }
    if (options.pending) {
      mediaIds.push(await sampleMedia(project.id, "SCREENSHOT", "seeker-coast.webp", 0));
      mediaIds.push(await sampleMedia(project.id, "SCREENSHOT", "night-flight.webp", 1));
    }
    const { id } = await db.release.create({ data: {
      projectId: project.id, createdById: ownerId, versionCode: 12, versionName: "0.8.2",
      minSdk: 29, changelog: "Private changelog.\n- [ ] Try the new map.",
      accessPolicy: { create: { requireInviteAcceptance: false, requireLinkedWallet: Boolean(options.access),
        requireVerifiedSeeker: options.access === "SGT" } },
      buildAsset: { create: {
        storageKey: "projects/" + project.id + "/fixture.apk", bucket, originalFileName: "private-name.apk",
        contentType: "application/vnd.android.package-archive", fileSizeBytes: 127431200,
        validatedAt: new Date(), sha256Checksum: "f".repeat(64), hasApkSignature: true, signerSha256: "a".repeat(64),
        androidDebugCertificate: false,
      } },
    } });
    return db.betaListing.create({ data: {
      releaseId: id, mode: options.unlisted ? "UNLISTED" : "PUBLIC", review: options.pending ? "PENDING" : "APPROVED",
      publisherName, name, category, description, mediaIds, maxSeats: options.pending ? 32 : null,
      testingFocus: "Finish your first run. Can you pick up where you left off after restarting?",
    } });
  }
  async function capture(page: Page, label: string, widths: number[]) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: width < 600 ? 844 : 960 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].filter(img => img.loading !== "lazy").map(img => img.decode().catch(() => undefined)));
      });
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), label + " at " + width).toBeLessThanOrEqual(width);
      if (width === 390 || width === 1440)
        await page.screenshot({ path: testInfo.outputPath(label + "-" + width + ".png"), fullPage: true, animations: "disabled" });
    }
  }
  async function axe(page: Page) {
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect.soft(violations.map(v => [v.id, v.nodes.slice(0, 3).map(n => [n.target, n.failureSummary])]), page.url()).toEqual([]);
  }
  async function appearance(page: Page, theme: "light" | "dark") {
    if (await page.locator("html").getAttribute("data-theme") !== theme) {
      await page.getByRole("button", { name: "Switch to " + theme + " theme" }).click();
    }
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  }

  try {
    const publisher = await person(false);
    ownerId = publisher.id;
    const admin = await person(true);
    const main = await sample("Aster Trails", "Tiny Peaks", "GAMES", "Glide across a chain of floating islands in a one-thumb racing adventure.", { pending: true, banner: "seeker-coast.webp" });
    const direct = await sample("Studio secret", "Studio hidden", "GAMES", "Unlisted beta", { unlisted: true });
    const seeker = await sample("Moon Patrol", "Orbit Studio", "GAMES", "Dodge asteroids and race the night sky.", { access: "SGT", banner: "night-flight.webp" });
    await sample("Drift Journal", "Sun Club", "SOCIAL", "Turn walks into short stories with friends.", { banner: "flight.webp" });
    await sample("Pocket Archive", "Origin", "TOOLS", "Organize your collection from a single wallet.", { access: "WALLET" });
    const guest = await reviewPage(browser, contexts, errors);
    const moderator = await reviewPage(browser, contexts, errors);
    guest.setDefaultTimeout(10_000);
    moderator.setDefaultTimeout(10_000);
    const detailUrl = baseUrl + "/beta/" + main.id;
    const imageUrl = baseUrl + "/api/betas/" + main.id + "/image";
    const downloadUrl = baseUrl + "/api/downloads/" + main.releaseId;
    const card = guest.getByRole("link", { name: "View " + main.name + " beta" });
    const pending = moderator.locator('[data-listing-id="' + main.id + '"]');

    await test.step("Only admins can inspect a pending submission", async () => {
      await guest.goto(baseUrl + "/explore");
      await expect(card).toHaveCount(0);
      expect(await guest.content()).not.toContain(direct.id);
      expect(await guest.content()).not.toContain(main.id);
      expect((await guest.request.get(imageUrl)).status()).toBe(404);
      expect(await (await guest.request.get(detailUrl)).text()).not.toContain(main.name);
      const apk = baseUrl + "/api/admin/betas/" + main.id + "/apk";
      const anonymous = await guest.request.get(apk, { maxRedirects: 0 });
      expect([401, 403, 404]).toContain(anonymous.status());
      await moderator.setViewportSize({ width: 1440, height: 960 });
      await moderator.goto(baseUrl + "/sign-in?method=password&returnTo=%2Fadmin%2Fbetas");
      await moderator.getByLabel("Email", { exact: true }).fill(admin.email);
      await moderator.getByLabel("Password", { exact: true }).fill(password);
      const signedIn = moderator.waitForResponse(r => r.url().endsWith("/api/auth/sign-in/email"));
      await moderator.getByRole("button", { name: "Sign in", exact: true }).click();
      expect((await signedIn).status()).toBe(200);
      await expect(moderator).toHaveURL(baseUrl + "/admin/betas", { timeout: 20_000 });
      await expect(pending).toContainText(main.name);
      await expect(pending.getByRole("button", { name: "Approve", exact: true })).toBeVisible();
      await expect(pending.getByText("Project profile differs.", { exact: true })).toBeVisible();
      await expect(pending.getByRole("img", { name: main.name + " icon" })).toBeVisible();
      await expect(pending.getByRole("img", { name: /App screenshot/ })).toHaveCount(2);
      const download = pending.getByRole("link", { name: "Inspect APK" });
      await expect(download).toBeHidden();
      await pending.locator("summary").click();
      await expect(download).toBeVisible();
      await pending.locator("summary").click();
      for (const [decision, confirm] of [["Request changes", "Confirm request"], ["Reject", "Confirm rejection"]] as const) {
        await pending.getByRole("button", { name: decision, exact: true }).click();
        const note = pending.getByLabel("Review note");
        const submit = pending.getByRole("button", { name: confirm, exact: true });
        await expect(note).toHaveValue("");
        await note.fill(" 1234 ");
        await expect(submit).toBeDisabled();
        await note.fill("Please clarify the testing focus.");
        await expect(submit).toBeEnabled();
        await pending.getByRole("button", { name: "Cancel" }).click();
      }
      await capture(moderator, "review", [390, 1440]);
      await axe(moderator);
      const inspect = await moderator.request.get(apk, { maxRedirects: 0 });
      expect([302, 307]).toContain(inspect.status());
      expect(new URL(inspect.headers().location).origin).toBe(storageOrigin);
      expect(await db.downloadEvent.count({ where: { releaseId: main.releaseId } })).toBe(0);
      await pending.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(pending).toHaveCount(0);
      await moderator.getByRole("link", { name: "Live", exact: true }).click();
      await pending.getByRole("button", { name: "Feature", exact: true }).click();
      await expect(pending.getByRole("button", { name: "Unfeature" })).toBeVisible();
    });

    await test.step("The catalog never includes unlisted or unreviewed content; search and filters are shareable", async () => {
      await guest.reload();
      await expect(card).toContainText("Featured beta");
      await expect(card).toContainText("32");
      expect(await guest.content()).not.toMatch(/Studio secret|Unreviewed edit|Private changelog|Never expose this edit|private-name\.apk/);
      await capture(guest, "explore", [320, 390, 768, 1024, 2560, 1440]);
      await axe(guest);
      await appearance(guest, "dark");
      await capture(guest, "explore-dark", [1440, 390]);
      await axe(guest);
      await guest.getByRole("searchbox").fill(run);
      await guest.getByRole("searchbox").press("Enter");
      await expect(guest.getByRole("heading", { name: "No matching betas" })).toBeVisible();
      await guest.getByRole("link", { name: "Clear filters" }).click();
      await expect(card).toBeVisible();
      const filters = guest.getByRole("button", { name: "Filters", exact: true });
      if (await filters.isVisible()) {
        await expect(filters).toHaveAttribute("aria-expanded", "false");
        await filters.click();
      }
      await guest.getByRole("button", { name: "Games", exact: true }).click();
      await expect(guest).toHaveURL(/category=GAMES/);
      await expect(guest.getByRole("link", { name: "View Drift Journal beta" })).toHaveCount(0);
      await guest.getByLabel("Access requirements").selectOption("SGT");
      await expect(guest).toHaveURL(/access=SGT/);
      await expect(card).toHaveCount(0);
      await guest.getByRole("link", { name: "View Moon Patrol beta" }).click();
      await expect(guest).toHaveURL(baseUrl + "/beta/" + seeker.id);
      await expect(guest.getByRole("region", { name: "Beta access" })).toContainText("SGT required");
      await expect(guest.getByRole("button", { name: "Join beta" })).toHaveCount(0);
      await expect(guest.getByRole("button", { name: "Connect wallet" })).toBeVisible();
      await expect(guest.getByRole("button", { name: "Verify Seeker Genesis Token" })).toHaveCount(0);
      await capture(guest, "sgt", [390]);
      await guest.goto(baseUrl + "/explore");
      const search = guest.getByRole("searchbox");
      await search.fill("tiny peaks");
      await search.press("Enter");
      await expect(guest).toHaveURL(/q=tiny[+]peaks/);
      await expect(card).toBeVisible();
      await expect(guest.getByRole("link", { name: "View Moon Patrol beta" })).toHaveCount(0);
      await card.click();
      await expect(guest).toHaveURL(detailUrl);
    });

    await test.step("Open the app and join only on demand", async () => {
      await expect(guest.getByRole("heading", { name: main.name, exact: true })).toBeVisible();
      await expect(guest.getByText(main.testingFocus)).toBeVisible();
      await expect(guest.locator('meta[property="og:image"]')).toHaveAttribute("content", imageUrl);
      expect((await guest.request.get(imageUrl)).headers()["content-type"]).toMatch(/^image\//);
      expect(await guest.content()).not.toMatch(/Private changelog|private-name\.apk|Never expose this edit|Unreviewed edit/);
      expect(await db.betaEnrollment.count({ where: { releaseId: main.releaseId } })).toBe(0);
      const firstShot = guest.getByRole("button", { name: "View screenshot 1 full screen" });
      await firstShot.scrollIntoViewIfNeeded();
      await expect(firstShot.getByRole("img")).toBeVisible();
      await firstShot.getByRole("img").evaluate((image: HTMLImageElement) => image.decode());
      await firstShot.click();
      const viewer = guest.getByRole("dialog", { name: "Screenshot viewer" });
      await viewer.getByRole("button", { name: "Next screenshot", exact: true }).click();
      await viewer.getByAltText("App screenshot 2").evaluate((image: HTMLImageElement) => image.decode());
      await guest.keyboard.press("Escape");
      await expect(viewer).toBeHidden();
      await guest.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await capture(guest, "beta-dark", [1440, 390]);
      await axe(guest);
      await appearance(guest, "light");
      await capture(guest, "beta", [320, 768, 1024, 1440, 390]);
      await axe(guest);
      const join = guest.getByRole("button", { name: "Join beta" });
      await expect(join).toBeInViewport({ ratio: 1 });
      await join.click();
      await expect(guest).toHaveURL(baseUrl + "/tester/releases/" + main.releaseId);
      await expect(guest.getByRole("link", { name: "Download APK" })).toBeVisible();
      await expect(guest.getByText(main.testingFocus)).toBeVisible();
      await capture(guest, "joined", [390]);
      const rows = await db.betaEnrollment.findMany({ where: { releaseId: main.releaseId } });
      expect(rows).toHaveLength(1);
      expect(rows[0].source).toBe("OPEN");
      users.push(rows[0].userId);
      await guest.getByRole("link", { name: "View beta listing" }).click();
      await expect(guest).toHaveURL(detailUrl);
      await expect(guest.getByRole("link", { name: /Open beta/ })).toHaveAttribute("href", "/tester/releases/" + main.releaseId);
      await guest.getByText("Report this beta", { exact: true }).click();
      await guest.getByRole("combobox", { name: "Reason" }).selectOption("IMPERSONATION");
      await guest.getByLabel("What happened?").fill("The publisher name appears to belong to someone else.");
      await guest.getByRole("button", { name: "Send report" }).click();
      await expect(guest.getByText(/report was sent to SeekerHub/)).toBeVisible();
    });

    await test.step("A builder corrects an approved listing without replacing the live content until reviewed", async () => {
      const builder = await reviewPage(browser, contexts, errors);
      const path = "/builder/apps/explore-" + run + "-0/releases/" + main.releaseId;
      await db.appProject.update({ where: { id: projects[0] }, data: { name: main.name, description: "A colorful island race." } });
      await builder.goto(baseUrl + "/sign-in?method=password&returnTo=" + encodeURIComponent(path));
      await builder.getByLabel("Email", { exact: true }).fill(publisher.email);
      await builder.getByLabel("Password", { exact: true }).fill(password);
      await builder.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(builder).toHaveURL(baseUrl + path);
      await builder.getByRole("button", { name: "QR code", exact: true }).click();
      const dialog = builder.getByRole("dialog");
      await expect(dialog.locator("canvas")).toBeVisible();
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
      await dialog.screenshot({ path: testInfo.outputPath("public-qr.png") });
      await builder.keyboard.press("Escape");
      for (const action of ["Request changes", "Approve"]) {
        await builder.getByRole("button", { name: "Edit public listing" }).click();
        const editor = builder.getByRole("group", { name: "Edit public listing" });
        const focus = editor.getByLabel("Testing focus");
        if (action === "Approve") await expect(focus).toHaveValue("Check the race.");
        await focus.fill(action === "Approve" ? "Race twice and check your saved lap time." : "Check the race.");
        await editor.getByRole("checkbox").check();
        await editor.getByRole("button", { name: "Submit changes for review" }).click();
        await expect(builder.getByText("Update pending review", { exact: true })).toBeVisible();
        await guest.goto(detailUrl);
        await expect(guest.getByText(main.testingFocus)).toBeVisible();
        expect(await guest.content()).not.toContain("A colorful island race.");
        await moderator.goto(baseUrl + "/admin/betas");
        await expect(pending).toContainText("Listing update");
        await expect(pending).toContainText("A colorful island race.");
        await pending.getByRole("button", { name: action, exact: true }).click();
        if (action === "Request changes") {
          await pending.getByLabel("Review note").fill("Tell players what to check after the race.");
          await pending.getByRole("button", { name: "Confirm request" }).click();
        }
        await expect(pending).toHaveCount(0);
        await builder.reload();
        if (action === "Request changes") await expect(builder.getByText("Tell players what to check after the race.")).toBeVisible();
      }
      await guest.reload();
      await expect(guest.getByText("Race twice and check your saved lap time.")).toBeVisible();
      await expect(guest.getByRole("link", { name: /Open beta/ })).toHaveAttribute("href", "/tester/releases/" + main.releaseId);
    });

    await test.step("A new public version is discoverable in My betas but does not take a place", async () => {
      const { projectId } = await db.release.findUniqueOrThrow({ where: { id: main.releaseId } });
      const update = await db.release.create({ data: {
        projectId, createdById: ownerId, versionCode: 13, versionName: "0.9.0", changelog: "A new island",
        accessPolicy: { create: { requireInviteAcceptance: false } },
        buildAsset: { create: {
          storageKey: "projects/" + projectId + "/fixture-update.apk", bucket, originalFileName: "update.apk",
          contentType: "application/vnd.android.package-archive", fileSizeBytes: 123000000,
          validatedAt: new Date(), sha256Checksum: "e".repeat(64), hasApkSignature: true, signerSha256: "a".repeat(64),
          androidDebugCertificate: false,
        } },
        betaListing: { create: {
          name: main.name, mode: "PUBLIC", review: "APPROVED", category: main.category,
          publisherName: main.publisherName, mediaIds: main.mediaIds, testingFocus: "Unlock an island.",
        } },
      }, include: { betaListing: true } });
      await guest.goto(baseUrl + "/tester");
      await expect(guest.getByRole("link", { name: /Open beta/ })).toHaveAttribute("href", "/tester/releases/" + main.releaseId);
      const offer = guest.getByRole("link", { name: "View new public beta · 0.9.0" });
      await expect(offer).toBeVisible();
      await capture(guest, "updates", [390, 1440]);
      await offer.click();
      await expect(guest).toHaveURL(baseUrl + "/beta/" + update.betaListing!.id);
      await expect(guest.getByRole("button", { name: "Join beta" })).toBeVisible();
      expect(await db.betaEnrollment.count({ where: { releaseId: update.id } })).toBe(0);
      await guest.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Explore" }).click();
      await expect(guest).toHaveURL(baseUrl + "/explore");
      await expect(card).toHaveAttribute("href", "/beta/" + update.betaListing!.id);
      await capture(guest, "workspace", [1024, 1440, 390]);
      await axe(guest);
    });

    await test.step("Suspension removes the listing, image and future downloads even for joined testers", async () => {
      await moderator.getByRole("link", { name: "Unresolved reports" }).click();
      await expect(pending).toContainText("The publisher name appears");
      await pending.getByRole("button", { name: "Suspend project" }).click();
      await pending.getByLabel("Review note").fill("Hold the project while we verify publisher identity.");
      await pending.getByRole("checkbox").check();
      await pending.getByRole("button", { name: "Confirm suspension" }).click();
      await expect.poll(async () => (await db.betaListing.findUniqueOrThrow({ where: { id: main.id } })).review).toBe("SUSPENDED");
      await guest.goto(baseUrl + "/explore");
      await expect(card).toHaveCount(0);
      expect((await guest.request.get(imageUrl)).status()).toBe(404);
      expect([403, 404]).toContain((await guest.request.get(downloadUrl, { maxRedirects: 0 })).status());
      await guest.goto(detailUrl);
      await expect(guest.getByRole("heading", { name: "This beta is unavailable." })).toBeVisible();
      await expect(guest.getByRole("link", { name: "My betas" })).toHaveAttribute("href", "/tester");
      expect(await guest.content()).not.toContain(main.name);
    });

    await test.step("builder search works on mobile and consent is reset after editing or closing", async () => {
      await moderator.setViewportSize({ width: 320, height: 640 });
      await moderator.goto(baseUrl + "/admin");
      await moderator.getByRole("searchbox", { name: "Find a builder by name or email" }).fill(admin.email);
      await moderator.getByRole("button", { name: "Search", exact: true }).click();
      await expect(moderator).toHaveURL(url => url.searchParams.get("q") === admin.email);
      const summary = moderator.locator("summary").filter({ hasText: admin.email });
      await summary.click();
      const consent = moderator.getByRole("checkbox", { name: /Confirm new quotas/ });
      await consent.check();
      await moderator.getByRole("spinbutton", { name: "Projects", exact: true }).fill("4");
      await expect(consent).not.toBeChecked();
      await consent.check();
      await summary.click();
      await expect(consent).toBeHidden();
      await summary.click();
      await expect(consent).not.toBeChecked();
      expect(await moderator.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect((await new AxeBuilder({ page: moderator }).analyze()).violations).toEqual([]);
      await moderator.screenshot({ path: testInfo.outputPath("admin-mobile.png"), fullPage: true });
    });
  } finally {
    try {
      await Promise.all(contexts.map(context => context.close()));
      expect.soft(errors).toEqual([]);
      for (const Key of keys) await storage.send(new DeleteObjectCommand({ Bucket: bucket, Key }));
      await db.projectMedia.deleteMany({ where: { projectId: { in: projects } } });
      await db.betaPackage.deleteMany({ where: { packageName: { startsWith: packagePrefix } } });
      await db.auditLog.deleteMany({ where: { actorUserId: { in: users } } });
      await db.user.deleteMany({ where: { id: { in: users } } });
    } finally { storage.destroy(); await db.$disconnect(); }
  }
});
