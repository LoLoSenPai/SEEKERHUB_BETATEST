import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { expect, test, type Page } from "@playwright/test";
import { captureWorkspace } from "../fixtures/workspace-capture";
import { dropFiles } from "../fixtures/drop-files";
import AxeBuilder from "@axe-core/playwright";
import { hashPassword } from "better-auth/crypto";
import sharp from "sharp";

async function expectImagesReady(page: Page) {
  await expect.poll(() => page.locator("img").evaluateAll((images: HTMLImageElement[]) => images
    .filter(image => !image.complete || !image.naturalWidth)
    .map(image => ({ alt: image.alt, width: image.width, loading: image.loading, optimizer: image.src.includes("/_next/image") })))).toEqual([]);
}

async function waitForWorkspaceAppearance(page: Page) {
  await test.step(`Workspace readiness: ${new URL(page.url()).pathname}`, async () => {
    try {
      await page.waitForFunction(() => {
        // Read computed styles before checking fonts: layout can trigger font loading.
        const revealed = [...document.querySelectorAll(".workspace-enter")].every(element => {
          const style = getComputedStyle(element);
          return style.opacity === "1" && (style.transform === "none" || style.transform === "matrix(1, 0, 0, 1, 0, 0)");
        });
        const moving = document.getAnimations().some(animation =>
          Number.isFinite(animation.effect?.getComputedTiming().endTime) &&
          animation.playState !== "finished" && animation.playState !== "idle",
        );
        return document.fonts.status === "loaded" && revealed && !moving;
      }, undefined, { timeout: 5_000, polling: "raf" });
    } catch (cause) {
      const diagnostics = await bounded(page.evaluate(() => ({
        url: location.href,
        fontsStatus: document.fonts.status,
        fonts: [...document.fonts].map(font => ({ family: font.family, status: font.status })),
        workspaces: [...document.querySelectorAll(".workspace-enter")].map(element => ({
          opacity: getComputedStyle(element).opacity, transform: getComputedStyle(element).transform,
        })),
        animations: document.getAnimations().map(animation => ({
          name: animation instanceof CSSAnimation ? animation.animationName : animation.id,
          playState: animation.playState, playbackRate: animation.playbackRate,
          currentTime: String(animation.currentTime),
          endTime: String(animation.effect?.getComputedTiming().endTime),
        })),
      })), 1_000, "readiness diagnostics").catch(error => ({ unavailable: String(error) }));
      throw new Error(`Workspace did not settle within 5000ms: ${JSON.stringify(diagnostics)}`, { cause });
    }
  });
}

async function bounded<T>(operation: Promise<T>, timeout: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} exceeded ${timeout}ms`)), timeout);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

test("builder adds private app images and an invited tester can return to feedback", async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const databaseUrl = process.env.DATABASE_URL;
  const baseUrl = process.env.PLAYWRIGHT_BASE_URL ?? process.env.NEXT_PUBLIC_APP_URL;
  const endpoint = process.env.S3_ENDPOINT;
  if (process.env.RUN_INTEGRATION_TESTS !== "true" || !databaseUrl || !baseUrl || !endpoint ||
      !new URL(databaseUrl).pathname.includes("test") ||
      [databaseUrl, baseUrl, endpoint].some(value => !["127.0.0.1", "localhost"].includes(new URL(value).hostname))) {
    throw new Error("Only an explicitly enabled disposable local test environment is allowed.");
  }
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  const builder = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  const tester = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, colorScheme: "light" });
  const outsider = await browser.newContext();
  const contexts = [["builder", builder], ["tester", tester], ["outsider", outsider]] as const;
  const traced = new Set<string>();
  let primaryFailure = false;
  const id = randomUUID();
  const email = `images-${id}@example.test`;
  const password = `Review-${id}`;
  const pageErrors: string[] = [];
  for (const context of [builder, tester]) {
    const octets = randomBytes(2);
    await context.setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${octets[0]}.${octets[1]}` });
    context.on("page", page => page.on("pageerror", error => pageErrors.push(error.message)));
  }
  try {
    for (const [name, context] of contexts) {
      await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
      traced.add(name);
    }
    const owner = await prisma.user.create({ data: { name: "Media QA builder", email, emailVerified: true, builderProfile: { create: {} } } });
    await prisma.account.create({ data: { userId: owner.id, accountId: owner.id, providerId: "credential", password: await hashPassword(password) } });
    const project = await prisma.appProject.create({ data: { ownerId: owner.id, name: "Orbit Notes", publisherName: "Orbit Labs", slug: `media-${id}`, description: "A quieter place for everyday ideas. Local QA fixture." } });
    const release = await prisma.release.create({ data: { projectId: project.id, createdById: owner.id, versionName: "0.8.3", versionCode: 83, changelog: "Try saving a note and send us your feedback.\n- [ ] Save a note", accessPolicy: { create: { requireInviteAcceptance: true } } } });
    const token = randomBytes(24).toString("base64url");
    await prisma.inviteLink.create({ data: { projectId: project.id, releaseId: release.id, createdById: owner.id, tokenHash: createHash("sha256").update(token).digest("hex"), label: "Review testers" } });
    const page = await builder.newPage();
    await page.goto(`${baseUrl}/sign-in?method=password&returnTo=${encodeURIComponent(`/builder/apps/${project.slug}`)}`);
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/builder/apps/${project.slug}`));
    await expect(page.getByRole("heading", { name: "Orbit Notes", exact: true, level: 1 })).toBeVisible();
    await page.getByRole("link", { name: "App profile", exact: true }).click();
    await waitForWorkspaceAppearance(page);
    await test.step("Screenshot: builder fallback", () => page.screenshot({ path: testInfo.outputPath("builder-fallback-desktop.png"), fullPage: false, caret: "initial", timeout: 5_000 }));
    const asset = await readFile("public/images/workspace-atmosphere.png");
    const image = await sharp(asset).resize(1200, 600).png().toBuffer();
    const screenshot = await sharp(asset).resize(1080, 1920).png().toBuffer();
    const manager = page.getByRole("region", { name: "Project images" });
    const png = { name: "note.png", mimeType: "image/png", buffer: image };
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of ["light", "dark"]) {
        if (await page.locator("html").getAttribute("data-theme") !== theme) {
          await page.getByRole("button", { name: "Account and appearance", exact: true }).click();
          await page.getByRole("button", { name: `Switch to ${theme} theme`, exact: true }).click();
          await page.keyboard.press("Escape");
        }
        await manager.scrollIntoViewIfNeeded();
        await page.mouse.move(0, 0);
        await waitForWorkspaceAppearance(page);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await expect(manager.locator('input[type="file"]:visible')).toHaveCount(0);
        await test.step(`Axe: empty media ${theme} ${width}`, async () => {
          expect((await new AxeBuilder({ page }).include("#images").analyze()).violations).toEqual([]);
        }, { timeout: 15_000 });
        await test.step(`Screenshots: empty media ${theme} ${width}`, async () => {
          await page.screenshot({ path: testInfo.outputPath(`media-picker-empty-${theme}-${width}.png`), fullPage: false, caret: "initial", timeout: 5_000 });
          await manager.screenshot({ path: testInfo.outputPath(`media-picker-card-${theme}-${width}.png`), timeout: 5_000 });
        });
      }
    }
    let releaseUpload!: () => void;
    const uploadGate = new Promise<void>(resolve => { releaseUpload = resolve; });
    await page.route("**/api/project-media?**", async route => {
      if (route.request().method() === "POST") await uploadGate;
      await route.continue();
    });
    for (const [label, kind] of [["Add app icon", "ICON"], ["Add app banner", "BANNER"], ["Add screenshot", "SCREENSHOT"]]) {
      await expect(manager.getByRole("button", { name: label, exact: true })).toBeEnabled();
      const picker = manager.getByRole("button", { name: label, exact: false });
      await picker.focus();
      const fileChooserPromise = page.waitForEvent("filechooser");
      await picker.press("Enter");
      const fileChooser = await fileChooserPromise;
      await fileChooser.setFiles({ name: "qa-image.png", mimeType: "image/png", buffer: kind === "SCREENSHOT" ? screenshot : image });
      if (kind === "ICON") {
        await expect(manager.getByRole("img", { name: "app icon", exact: true })).toHaveAttribute("src", /^blob:/);
        await expect(manager.getByText("Saving...", { exact: true })).toBeVisible();
        expect(await prisma.projectMedia.count({ where: { projectId: project.id } })).toBe(0);
        await expect(manager.getByRole("button", { name: "Replace app icon", exact: true })).toBeDisabled();
        await dropFiles(manager.getByRole("button", { name: "Add app banner" }), [png], false);
        await expect(manager.getByRole("img", { name: "app banner" })).toHaveCount(0);
        releaseUpload();
      }
      await expect(manager.getByRole("status")).toHaveText(/saved\./);
      await expect.poll(() => prisma.projectMedia.count({ where: { projectId: project.id, kind: kind as "ICON" | "BANNER" | "SCREENSHOT", status: "READY" } })).toBe(1);
    }
    await page.unroute("**/api/project-media?**");
    expect(await prisma.projectMedia.findFirst({ where: { projectId: project.id, kind: "BANNER", status: "READY" }, select: { width: true, height: true } })).toEqual({ width: 1200, height: 600 });
    await manager.getByRole("button", { name: "Replace app banner", exact: true }).focus();
    const replacementChooserPromise = page.waitForEvent("filechooser");
    await page.keyboard.press("Enter");
    await (await replacementChooserPromise).setFiles({ name: "replacement.png", mimeType: "image/png", buffer: image });
    await expect(manager.getByRole("status")).toHaveText("App banner saved.");
    const addScreenshot = manager.getByRole("button", { name: "Add screenshot", exact: true });
    const second = { ...png, name: "second.png", buffer: screenshot };
    const invalid = { name: "invalid.txt", mimeType: "text/plain", buffer: Buffer.from("not an image") };
    let attempts = 0;
    await page.route("**/api/project-media?**", async route => {
      if (route.request().method() === "POST" && ++attempts === 2) {
        await route.fulfill({ status: 422, json: { error: "Rejected third screenshot." } });
      } else await route.continue();
    });
    await dropFiles(addScreenshot, [second, invalid]);
    await expect(manager.getByRole("alert")).toContainText("Choose a static JPEG");
    await dropFiles(addScreenshot, Array.from({ length: 5 }, (_, i) => ({ ...png, name: `${i}.png`, buffer: Buffer.from("image") })));
    await expect(manager.getByRole("alert")).toContainText("Screenshot slots left: 4");
    await dropFiles(manager.getByRole("button", { name: "Replace screenshot 1" }), [second, png]);
    await expect(manager.getByRole("alert")).toContainText("Choose one image");
    expect(attempts).toBe(0);
    await dropFiles(addScreenshot, [second, png]);
    await expect(manager.getByRole("alert")).toContainText("Stopped at screenshot 2 of 2. 1 saved.");
    await expect(manager.getByText("2 / 5", { exact: true })).toBeVisible();
    await manager.getByRole("button", { name: "Retry upload" }).click();
    await expect(manager.getByRole("status")).toHaveText("Screenshot saved.");
    expect(attempts).toBe(3);
    await expect(manager.getByText("3 / 5", { exact: true })).toBeVisible();
    await page.unroute("**/api/project-media?**");
    await manager.getByRole("button", { name: "Remove screenshot 3" }).click();
    await expect(manager.getByRole("status")).toHaveText("Image removed.");
    const previousOrder = await prisma.projectMedia.findMany({ where: { projectId: project.id, kind: "SCREENSHOT", status: "READY" }, orderBy: { position: "asc" }, select: { id: true } });
    const secondGrip = manager.getByRole("button", { name: "Move screenshot 2", exact: true });
    await secondGrip.focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Space");
    await expect(manager.getByRole("status")).toHaveText("Screenshot order saved.");
    expect((await prisma.projectMedia.findMany({ where: { projectId: project.id, kind: "SCREENSHOT", status: "READY" }, orderBy: { position: "asc" }, select: { id: true } })).map(row => row.id)).toEqual(previousOrder.map(row => row.id).reverse());
    await expect(manager.getByRole("button", { name: "Move screenshot 1", exact: true })).toBeEnabled();
    await waitForWorkspaceAppearance(page);
    await manager.getByRole("button", { name: "Move screenshot 1", exact: true }).scrollIntoViewIfNeeded();
    const grip = await manager.getByRole("button", { name: "Move screenshot 1", exact: true }).boundingBox();
    const destination = await manager.locator("[data-media-id]").nth(1).boundingBox();
    expect(grip).not.toBeNull(); expect(destination).not.toBeNull();
    await page.mouse.move(grip!.x + grip!.width / 2, grip!.y + grip!.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip!.x + grip!.width / 2 + 15, grip!.y + grip!.height / 2, { steps: 5 });
    await page.mouse.move(destination!.x + destination!.width / 2, destination!.y + destination!.height / 2, { steps: 15 });
    await page.mouse.up();
    await expect.poll(async () => (await prisma.projectMedia.findMany({ where: { projectId: project.id, kind: "SCREENSHOT", status: "READY" }, orderBy: { position: "asc" }, select: { id: true } })).map(row => row.id)).toEqual(previousOrder.map(row => row.id));
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await manager.scrollIntoViewIfNeeded(); await page.mouse.move(0, 0);
      await waitForWorkspaceAppearance(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect((await new AxeBuilder({ page }).include("#images").analyze()).violations).toEqual([]);
      await manager.screenshot({ path: testInfo.outputPath(`media-populated-${width}.png`), timeout: 5_000 });
    }
    const originalIcon = await manager.getByRole("img", { name: "app icon", exact: true }).getAttribute("src");
    await page.route("**/api/project-media?**", async route => route.request().method() === "POST"
      ? route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ error: "The test image was rejected." }) }) : route.continue());
    await dropFiles(manager.getByRole("img", { name: "app icon", exact: true }), [png]);
    await expect(manager.getByRole("alert")).toContainText("Your previous images are unchanged");
    await expect(manager.getByRole("img", { name: "app icon", exact: true })).toHaveAttribute("src", originalIcon!);
    await page.unroute("**/api/project-media?**");
    await manager.getByRole("button", { name: "Retry upload", exact: true }).click();
    await expect(manager.getByRole("status")).toHaveText("App icon saved.");
    await expect(manager.getByRole("alert")).toHaveCount(0);
    await page.route("**/api/project-media?**", async route => {
      if (route.request().method() !== "POST") { await route.continue(); return; }
      await route.fetch();
      await route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: "Response lost after save." }) });
    });
    await manager.locator('input[type="file"][aria-label="Replace app icon"]').setInputFiles({ name: "lost-response.png", mimeType: "image/png", buffer: image });
    await expect(manager.getByRole("alert")).toContainText("could not confirm the save");
    await expect(manager.getByRole("button", { name: "Retry upload", exact: true })).toHaveCount(0);
    await page.unroute("**/api/project-media?**");
    await manager.getByRole("button", { name: "Refresh images", exact: true }).click();
    await expect(manager.getByRole("status")).toHaveText("Images refreshed.");
    expect(await prisma.projectMedia.count({ where: { projectId: project.id, kind: "ICON", status: "READY" } })).toBe(1);
    await manager.getByRole("button", { name: "Remove screenshot 2", exact: true }).click();
    await expect(manager.getByRole("status")).toHaveText("Image removed.");
    const previewButton = manager.getByRole("button", { name: "Preview screenshots" });
    await previewButton.click();
    const single = page.getByRole("dialog", { name: "Screenshot viewer" });
    await expect(single.getByRole("img", { name: "App screenshot 1" })).toBeVisible();
    await expect(single.getByRole("button")).toHaveCount(1);
    await single.getByRole("button", { name: "Close screenshot viewer" }).click();
    await expect(previewButton).toBeFocused();
    await manager.locator('input[type="file"][aria-label="Add screenshot"]').setInputFiles({ name: "landscape.png", mimeType: "image/png", buffer: image });
    await expect(manager.getByRole("status")).toHaveText("Screenshot saved.");
    const thumbnail = await manager.getByRole("img", { name: "screenshot 2" }).boundingBox();
    expect(thumbnail!.width / thumbnail!.height).toBeCloseTo(2, 1);
    await page.goto(`${baseUrl}/builder/apps/${project.slug}`);
    await expect(page.getByRole("img", { name: "Orbit Notes icon" }).first()).toBeVisible();
    await expectImagesReady(page);
    await waitForWorkspaceAppearance(page);
    await test.step("Axe: builder with saved media", async () => {
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    }, { timeout: 15_000 });
    await test.step("Screenshot: builder with saved media", () => page.screenshot({ path: testInfo.outputPath("builder-media-desktop.png"), fullPage: false, caret: "initial", timeout: 5_000 }));
    const rows = await prisma.projectMedia.findMany({ where: { projectId: project.id, status: "READY" } });
    const profile = await prisma.builderProfile.findUniqueOrThrow({ where: { userId: owner.id } });
    const retained = await prisma.projectMedia.findMany({ where: { projectId: project.id } });
    expect(profile.usedStorageBytes).toBe(retained.reduce((sum, row) => sum + row.fileSizeBytes, 0n));
    expect(profile.reservedStorageBytes).toBe(0n);
    const hidden = await outsider.request.get(`${baseUrl}/api/project-media/${rows[0].id}/url`);
    expect(hidden.status()).toBe(404);
    const guest = await tester.newPage();
    const gated = await prisma.release.create({ data: { projectId: project.id, createdById: owner.id,
      versionName: "0.8.4", versionCode: 84, changelog: "Try a private build.",
      accessPolicy: { create: { requireInviteAcceptance: true, requireLinkedWallet: true, requireVerifiedSeeker: true } } } });
    const gatedToken = randomBytes(24).toString("base64url");
    const gatedInvite = await prisma.inviteLink.create({ data: { projectId: project.id, releaseId: gated.id, createdById: owner.id,
      tokenHash: createHash("sha256").update(gatedToken).digest("hex"), label: "SGT testers" } });
    const crawler = { headers: { "User-Agent": "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)" } };
    const inviteUrl = `${baseUrl}/invite/${gatedToken}`;
    const head = (await (await outsider.request.get(inviteUrl, crawler)).text()).split("</head>")[0];
    expect(head).toContain('property="og:title" content="Orbit Notes v0.8.4 | Android beta"');
    expect(head).toMatch(/property="og:description" content="[^"]*Orbit Labs[^"]*SGT/);
    expect(head).toContain('name="twitter:card" content="summary_large_image"');
    const imageUrl = head.match(/property="og:image" content="([^"]+)"/)?.[1];
    expect(imageUrl).toContain(`${baseUrl}/api/invite-images/`);
    expect(imageUrl).not.toContain(gatedToken);
    const preview = await outsider.request.get(imageUrl!);
    expect(preview.status()).toBe(200);
    expect(preview.headers()["cache-control"]).toContain("no-store");
    expect(await sharp(await preview.body()).metadata()).toMatchObject({ format: "jpeg", width: 1200, height: 600 });
    expect(await prisma.inviteClaim.count({ where: { inviteLinkId: gatedInvite.id } })).toBe(0);
    await guest.goto(`${baseUrl}/invite/${gatedToken}`);
    await expect(guest.getByRole("heading", { name: "Seeker Genesis Token required" })).toBeVisible();
    await expect(guest.getByRole("button", { name: /as guest/ })).toHaveCount(0);
    await expect(guest.getByText("By Orbit Labs")).toBeVisible();
    await waitForWorkspaceAppearance(guest);
    expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await guest.screenshot({ path: testInfo.outputPath("invite-sgt-mobile.png") });
    const gallery = guest.getByRole("region", { name: "App screenshots" });
    await expect(gallery.getByRole("img")).toHaveCount(2);
    await expect(gallery.getByRole("button", { name: "Previous screenshots" })).toBeDisabled();
    await gallery.getByRole("button", { name: "Next screenshots" }).click();
    await expect(gallery.getByRole("button", { name: "Previous screenshots" })).toBeEnabled();
    await expect(gallery.getByRole("img", { name: "App screenshot 2" })).toBeInViewport({ ratio: 0.95 });
    expect((await gallery.boundingBox())!.y).toBeLessThan((await guest.getByText("Invitation details").boundingBox())!.y);
    await guest.screenshot({ path: testInfo.outputPath("invite-gallery-mobile.png"), fullPage: true });
    await test.step("Mixed screenshots preserve their proportions and open full screen", async () => {
      const landscape = gallery.getByRole("img", { name: "App screenshot 2" });
      const box = (await landscape.boundingBox())!;
      expect(box.width).toBeCloseTo((await gallery.boundingBox())!.width, 0);
      expect(box.width / box.height).toBeCloseTo(2, 2);
      const trigger = gallery.getByRole("button", { name: "View screenshot 2 full screen" });
      await trigger.tap();
      const viewer = guest.getByRole("dialog", { name: "Screenshot viewer" });
      await expect(viewer.getByRole("img", { name: "App screenshot 2" })).toBeVisible();
      await expect(viewer.getByRole("status")).toHaveText("2 / 2");
      await expectImagesReady(guest);
      await guest.setViewportSize({ width: 844, height: 390 });
      await expect(viewer).toHaveCSS("height", "390px");
      await expect(viewer).toHaveCSS("width", "844px");
      await guest.screenshot({ path: testInfo.outputPath("viewer-landscape.png") });
      await viewer.getByRole("button", { name: "Previous screenshot" }).tap();
      await expect(viewer.getByRole("img", { name: "App screenshot 1" })).toBeVisible();
      await guest.setViewportSize({ width: 390, height: 844 });
      await guest.screenshot({ path: testInfo.outputPath("viewer-portrait.png") });
      await guest.keyboard.press("ArrowRight");
      await expect(viewer.getByRole("status")).toHaveText("2 / 2");
      const current = viewer.getByRole("img");
      await current.dispatchEvent("touchstart", { touches: [{ identifier: 1, clientX: 310, clientY: 400 }] });
      await current.dispatchEvent("touchend", { changedTouches: [{ identifier: 1, clientX: 70, clientY: 402 }] });
      await expect(viewer.getByRole("status")).toHaveText("1 / 2");
      await viewer.getByRole("button", { name: "Next screenshot", exact: true }).tap();
      await expect(viewer.getByRole("status")).toHaveText("2 / 2");
      await guest.keyboard.press("Escape");
      await expect(viewer).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await guest.setViewportSize({ width: 1440, height: 900 });
      const wide = (await landscape.boundingBox())!;
      expect(wide.width / wide.height).toBeCloseTo(2, 2);
      expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await gallery.screenshot({ path: testInfo.outputPath("gallery-desktop.png") });
      await guest.setViewportSize({ width: 390, height: 844 });
    });
    await prisma.inviteLink.update({ where: { id: gatedInvite.id }, data: { revokedAt: new Date() } });
    expect((await outsider.request.get(imageUrl!)).status()).toBe(404);
    const revoked = await outsider.request.get(inviteUrl, crawler);
    expect((await revoked.text()).split("</head>")[0]).not.toMatch(/Orbit Notes|og:image|0\.8\.4/);
    await guest.goto(`${baseUrl}/invite/${token}`);
    await guest.getByRole("button", { name: "Open beta access as guest", exact: true }).click();
    await expect(guest).toHaveURL(new RegExp(`/tester/releases/${release.id}`));
    await expect(guest.getByRole("heading", { name: "Orbit Notes", exact: true })).toBeVisible();
    await waitForWorkspaceAppearance(guest);
    const download = guest.getByRole("link", { name: "Download APK" });
    const box = await download.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThan(760);
    await expectImagesReady(guest);
    expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await test.step("Axe: tester with saved media", async () => {
      expect((await new AxeBuilder({ page: guest }).analyze()).violations).toEqual([]);
    }, { timeout: 15_000 });
    await test.step("Screenshot: tester with saved media", () => guest.screenshot({ path: testInfo.outputPath("tester-media-mobile.png"), fullPage: false, caret: "initial", timeout: 5_000 }));
    await expect(guest.getByLabel("Title", { exact: true })).toBeHidden();
    const saved = guest.waitForResponse(r => r.url().endsWith("/test-checks") && r.ok());
    await guest.getByRole("checkbox", { name: "Save a note" }).check();
    await saved;
    await guest.reload();
    await expect(guest.getByRole("checkbox", { name: "Save a note" })).toBeChecked();
    await guest.getByRole("button", { name: "Give feedback" }).click();
    await guest.getByRole("radio", { name: "Bug" }).check();
    await guest.getByLabel("Title", { exact: true }).fill("Saved note disappeared");
    await guest.getByLabel("Description", { exact: true }).fill("Reopened the local QA build after saving a note.");
    const attach = guest.getByText("Attach screenshot", { exact: true });
    await dropFiles(attach, [invalid]);
    await expect(guest.getByText(/No image attached/)).toBeVisible();
    await dropFiles(attach, [png, second]);
    await expect(guest.getByText("Attach one screenshot at a time.")).toBeVisible();
    await expect(guest.getByRole("img", { name: "Screenshot preview" })).toHaveCount(0);
    await guest.getByLabel("Attach screenshot").setInputFiles(png);
    await guest.getByRole("button", { name: "Remove screenshot" }).click();
    await dropFiles(attach, [png]);
    await expect(guest.getByRole("img", { name: "Screenshot preview" })).toBeVisible();
    await guest.getByRole("button", { name: "Submit feedback", exact: true }).click();
    await expect(guest.getByRole("status").filter({ hasText: "Feedback sent to the builder" })).toBeVisible();
    const report = await prisma.feedbackReport.findFirstOrThrow({ where: { releaseId: release.id } });
    const evidence = baseUrl + "/api/feedback/" + report.id + "/screenshot";
    expect((await tester.request.get(evidence)).headers()["content-type"]).toBe("image/webp");
    expect((await builder.request.get(evidence)).ok()).toBe(true);
    expect((await outsider.request.get(evidence)).status()).toBe(404);
    expect(report.notifyByEmail).toBe(false);
    // Same version name as the SGT-only APK but a different, accessible build.
    const patch = await prisma.release.create({ data: { projectId: project.id, createdById: owner.id,
      versionName: "0.8.4", versionCode: 85, changelog: "Save fix",
      accessPolicy: { create: { requireInviteAcceptance: true } },
    } });
    await page.setViewportSize({ width: 1536, height: 1024 });
    await page.goto(`${baseUrl}/builder/feedback?app=${project.slug}`);
    const reply = page.getByLabel("Reply to tester", { exact: true });
    await expect(page.getByRole("link", { name: /Open screenshot/ })).toBeVisible();
    await page.getByLabel("Target release").selectOption(patch.id);
    await page.getByLabel("Include a personal invitation to this build").check();
    await reply.fill("Could you try saving again in 0.8.4?");
    await page.getByRole("button", { name: "Search this page" }).click();
    await page.getByRole("searchbox").fill("no matching report");
    await expect(reply).toBeHidden();
    await page.getByRole("searchbox").press("Escape");
    await expect(reply).toHaveValue("Could you try saving again in 0.8.4?");
    await waitForWorkspaceAppearance(page);
    await page.screenshot({ path: testInfo.outputPath("feedback-inbox.png") });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Request retest" }).click();
    await expect(page.getByText("Update saved.")).toBeVisible();
    await guest.getByRole("navigation", { name: "Mobile workspace" }).getByRole("link", { name: "Feedback", exact: true }).click();
    await expect(guest.getByRole("heading", { name: "Saved note disappeared" })).toBeVisible();
    const accept = guest.getByRole("button", { name: "Accept retest invitation" });
    await expect(accept).toBeVisible();
    await expect(guest.getByText("Feedback sent.", { exact: true })).toBeHidden();
    expect(await accept.evaluate(el => el.getBoundingClientRect().bottom))
      .toBeLessThan(await guest.getByLabel("Reply to publisher", { exact: true }).evaluate(el => el.getBoundingClientRect().top));
    await waitForWorkspaceAppearance(guest);
    await captureWorkspace(guest, testInfo.outputPath("retest-offer-390.png"));
    expect(await prisma.betaEnrollment.count({ where: { releaseId: patch.id } })).toBe(0);
    await accept.click();
    await expect(guest).toHaveURL(new RegExp("/tester/releases/" + patch.id));
    expect(await prisma.betaEnrollment.count({ where: { releaseId: patch.id, userId: report.userId, source: "RETEST" } })).toBe(1);
    await guest.goto(baseUrl + "/tester/feedback");
    await expect(guest.getByRole("link", { name: /Retest .*85/ })).toHaveAttribute("href", "/tester/releases/" + patch.id);
    await guest.getByRole("button", { name: "Fixed", exact: true }).click();
    await expect(guest.getByRole("heading", { name: "Retest history" })).toBeVisible();
    expect(await prisma.feedbackRetest.count({ where: { reportId: report.id, releaseId: patch.id, fixed: true } })).toBe(1);
    await guest.getByLabel("Reply to publisher", { exact: true }).fill("Save now survives a restart.");
    await guest.getByRole("button", { name: "Send reply" }).click();
    await expect(guest.locator("li[data-author=TESTER]").getByText("Save now survives a restart.", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("Save now survives a restart.", { exact: true }).filter({ visible: true })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Mark as read" })).toBeVisible();
    await reply.fill("Thanks for testing the patch.");
    await page.getByRole("button", { name: "Send reply" }).click();
    await expect(page.locator("li[data-author=BUILDER]").getByText("Thanks for testing the patch.", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark as read" })).toHaveCount(0);
    await guest.reload();
    await expect(guest.getByText("Thanks for testing the patch.", { exact: true }).filter({ visible: true })).toHaveCount(1);
    await expect(guest.getByText("Could you try saving again in 0.8.4?", { exact: true }).filter({ visible: true })).toHaveCount(1);
    await waitForWorkspaceAppearance(guest);
    await expect(guest.locator("#workspace-content")).toHaveCount(1);
    await captureWorkspace(guest, testInfo.outputPath("conversation-390.png"));
    expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page: guest }).analyze()).violations).toEqual([]);
    expect((await prisma.feedbackMessage.findMany({ where: { reportId: report.id }, orderBy: { createdAt: "asc" } }))
      .map(row => row.author)).toEqual(["BUILDER", "TESTER", "BUILDER"]);
    await page.setViewportSize({ width: 1536, height: 1024 });
    await page.goto(baseUrl + "/builder/apps/" + project.slug);
    await page.getByText("Beta analytics", { exact: true }).click();
    await expect(page.getByRole("region", { name: "Beta progress" })).toContainText("Tester-confirmed fixes");
    await waitForWorkspaceAppearance(page);
    await page.screenshot({ path: testInfo.outputPath("beta-progress.png") });
    await prisma.downloadEvent.create({ data: { releaseId: release.id, userId: report.userId } });
    await guest.getByRole("navigation", { name: "Mobile workspace" }).getByRole("link", { name: "My betas", exact: true }).click();
    await expect(guest.getByRole("heading", { name: "Orbit Notes", exact: true })).toBeVisible();
    await expect(guest.getByText("Newer build available")).toBeVisible();
    await expect(guest.getByRole("link", { name: "Open that build" })).toHaveAttribute("href", "/tester/releases/" + release.id);
    await waitForWorkspaceAppearance(guest);
    await expect(guest.getByText("Feedback sent.", { exact: true })).toBeHidden();
    await guest.screenshot({ path: testInfo.outputPath("tester-update.png") });
    await guest.goto(baseUrl + "/tester/releases/" + patch.id);
    await guest.getByRole("button", { name: "Give feedback" }).click();
    const version = guest.getByLabel("Which build did you test?");
    // Include hidden markup: hydration must leave only one feedback form.
    await expect(version).toHaveCount(1);
    await expect(version).toHaveValue("");
    await version.selectOption(release.id);
    const description = "Tested the previous version on my phone.";
    await guest.getByLabel("Description", { exact: true }).fill(description);
    expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await guest.getByRole("button", { name: "Submit feedback", exact: true }).click();
    await expect(guest.getByRole("status").filter({ hasText: "Feedback sent to the builder" })).toBeVisible();
    expect(await prisma.feedbackReport.findFirstOrThrow({ where: { userId: report.userId, description } })).toMatchObject({ releaseId: release.id });
    await guest.goto(baseUrl + "/tester");
    await guest.getByRole("navigation", { name: "Mobile workspace" }).getByRole("link", { name: "Account", exact: true }).click();
    await expect(guest.getByRole("button", { name: "Sign out", exact: true })).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  } catch (error) {
    primaryFailure = true;
    throw error;
  } finally {
    const failed = primaryFailure || testInfo.status !== testInfo.expectedStatus;
    // Disconnect independently; trace/close failures must not replace the test failure.
    const cleanup = await Promise.allSettled([
      bounded(prisma.$disconnect(), 5_000, "Prisma disconnect"),
      ...contexts.map(async ([name, context]) => {
        try {
          if (traced.has(name)) {
            const path = failed ? testInfo.outputPath(`${name}-failure-trace.zip`) : undefined;
            await bounded(context.tracing.stop({ path }), 5_000, `${name} trace stop`);
            if (path) await testInfo.attach(`${name}-failure-trace`, { path, contentType: "application/zip" });
          }
        } finally {
          await bounded(context.close(), 5_000, `${name} context close`);
        }
      }),
    ]);
    const errors = cleanup.filter(result => result.status === "rejected").map(result => result.reason);
    if (errors.length) {
      if (!failed) throw new AggregateError(errors, "Project media cleanup failed");
      await testInfo.attach("cleanup-errors", { body: errors.map(String).join("\n"), contentType: "text/plain" }).catch(() => undefined);
    }
  }
});
