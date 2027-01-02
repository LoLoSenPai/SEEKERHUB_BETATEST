import { expect, test, type Page } from "@playwright/test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import nacl from "tweetnacl";
import bs58 from "bs58";
import sharp from "sharp";
import { createBuilder, localBrowser, localEnvironment } from "../fixtures/ai-mcp";
import { installWallet, walletName } from "../fixtures/review-wallet";

test.skip(process.env.REVIEW_STORE_IMPORT !== "true", "Requires the isolated Store provider fixture");
test.use({ trace: "off", serviceWorkers: "block" });

function observeImports(page: Page, origin: string) {
  const searches: string[] = [];
  const choices: { action: string; visibility: string }[] = [];
  page.on("request", request => {
    if (request.url() !== origin + "/api/builder/store-import" || request.method() !== "POST") return;
    const { action, appMint, visibility } = request.postDataJSON();
    if (action === "search") searches.push(appMint ?? "all");
    if (action === "prepare" || action === "submit") choices.push({ action, visibility });
  });
  return { searches, choices };
}

test("the button reserved before the first APK opens the same project after Store launch", async ({ baseURL, browser, page }, info) => {
  test.setTimeout(100_000);
  const { databaseUrl, origin } = localEnvironment(baseURL);
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  const other = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  try {
    await localBrowser(page.context(), origin);
    await localBrowser(other, origin);
    const builder = await createBuilder(db, "Unreleased game");
    await db.builderProfile.update({ where: { userId: builder.id }, data: { maxProjects: 1 } });
    const key = nacl.sign.keyPair();
    const { signedMessages } = await installWallet(page.context(), key);
    await builder.signIn(page);
    const open = async () => {
      await page.getByText("In-game feedback", { exact: true }).click();
      await expect(page.getByRole("button", { name: "Copy permanent link" })).toBeVisible();
      const link = page.getByRole("link", { name: /^https:.*\/live\// });
      const path = await link.getAttribute("href");
      if (!path?.startsWith("/live/")) throw new Error("Missing reservation");
      await expect(page.locator("pre[aria-label='Feedback button code']")).toContainText(path);
      return path;
    };
    const path = await open();
    await page.screenshot({ path: info.outputPath("reserved-desktop.png"), fullPage: true });
    // The first beta can set the package after the developer has embedded the URL.
    const discovery = await page.request.post("/api/builder/store-import", {
      headers: { origin }, data: { action: "search", wallet: bs58.encode(key.publicKey) },
    });
    const { packageName } = (await discovery.json()).apps.find((app: { name: string }) => app.name === "Prelaunch Fixture");
    await db.appProject.update({ where: { id: builder.projectId }, data: { androidPackageName: packageName } });
    const beta = await db.release.create({ data: {
      projectId: builder.projectId, createdById: builder.id, versionCode: 1, versionName: "1.0.0", changelog: "Private beta",
      accessPolicy: { create: { requireInviteAcceptance: true } },
      buildAsset: { create: { storageKey: crypto.randomUUID(), bucket: "test", originalFileName: "private.apk",
        contentType: "application/vnd.android.package-archive", fileSizeBytes: 123n, sha256Checksum: "f".repeat(64) } },
    } });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    expect(await open()).toBe(path);
    await page.screenshot({ path: info.outputPath("reserved-mobile.png"), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const visitor = await other.newPage();
    const buttonUrl = path + "?version=1.0.0&type=GENERAL";
    await visitor.goto(buttonUrl);
    await expect(visitor.getByRole("heading", { name: "Feedback is not open" })).toBeVisible();
    await expect(visitor.locator("body")).not.toContainText("Unreleased game");
    await visitor.screenshot({ path: info.outputPath("waiting.png") });
    expect(await db.storeLink.findUnique({ where: { projectId: builder.projectId } })).toBeNull();
    await page.getByRole("link", { name: "Connect Store app" }).click();
    await expect(page).toHaveURL(origin + "/builder/import?project=" + builder.slug);
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
    await click("Connect wallet");
    await click(walletName + " Detected");
    await expect(page.getByRole("button", { name: /Prelaunch Fixture/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Orchid Run/ })).toHaveCount(0);
    await page.getByRole("button", { name: /Prelaunch Fixture/ }).click();
    await expect(page.getByRole("radio", { name: "Private", exact: true })).toBeChecked();
    await page.getByRole("radio", { name: "Public in Explore" }).check();
    await click("Review import");
    expect(signedMessages).toHaveLength(0);
    await click("Sign and submit");
    await expect(page.getByRole("heading", { name: "Public in Explore" })).toBeVisible({ timeout: 12_000 });
    expect(signedMessages).toHaveLength(1);
    expect(await db.appProject.count({ where: { ownerId: builder.id } })).toBe(1);
    expect(await db.storeLink.findUnique({ where: { projectId: builder.projectId } })).toMatchObject({
      liveId: path.slice(6), isPublic: true, status: "ACTIVE",
    });
    await visitor.reload();
    await expect(visitor.getByRole("heading", { name: "Prelaunch Fixture" })).toBeVisible();
    await expect(visitor.locator("body")).not.toContainText("Private beta");
    expect(await db.release.findUnique({ where: { id: beta.id } })).toEqual(beta);
    await page.getByRole("link", { name: "Open project" }).click();
    await expect(page.getByRole("link", { name: "Open conversations" })).toHaveAttribute("href", path);
    await click("Make private");
    await click("Confirm private");
    await expect(page.getByRole("region", { name: "Store connection" })).toContainText("Private feedback page");
    await visitor.reload();
    await expect(visitor.getByRole("heading", { name: "Feedback is not open" })).toBeVisible();
  } finally {
    await other.close();
    await db.$disconnect();
  }
});

test("disconnecting while signing discards the signature", async ({ baseURL, page }) => {
  const { databaseUrl, origin } = localEnvironment(baseURL);
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  try {
    await localBrowser(page.context(), origin);
    const builder = await createBuilder(db, "Wallet change");
    const { signedMessages } = await installWallet(page.context(), nacl.sign.keyPair());
    await builder.signIn(page);
    const { choices } = observeImports(page, origin);
    await page.goto("/builder/import");
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
    await click("Connect wallet");
    await click(walletName + " Detected");
    await page.getByRole("button", { name: /DegenMerge/ }).click();
    await click("Review import");
    await page.evaluate(name => {
      type FixtureWallet = { name: string; features: {
        "solana:signMessage": { signMessage: (...args: unknown[]) => Promise<unknown> };
        "standard:disconnect": { disconnect: () => Promise<void> };
      } };
      // Simulate the publisher disconnecting before the adapter resolves signMessage.
      window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: {
        register(wallet: FixtureWallet) {
          if (wallet.name !== name) return;
          const feature = wallet.features["solana:signMessage"];
          const sign = feature.signMessage;
          feature.signMessage = async (...args) => {
            const result = await sign(...args);
            await wallet.features["standard:disconnect"].disconnect();
            return result;
          };
        },
      } }));
    }, walletName);
    await click("Sign and submit");
    await expect(page.getByRole("button", { name: "Connect wallet", exact: true })).toBeVisible();
    expect(signedMessages).toHaveLength(1);
    expect(choices).toEqual([{ action: "prepare", visibility: "PRIVATE" }]);
  } finally {
    await db.$disconnect();
  }
});

test("legacy unconfirmed imports stay private even after manual review", async ({ baseURL, browser, page }, info) => {
  test.setTimeout(110_000);
  const { databaseUrl, origin } = localEnvironment(baseURL);
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  const other = await browser.newContext({ baseURL });
  try {
    await localBrowser(page.context(), origin);
    await localBrowser(other, origin);
    const builder = await createBuilder(db, "Existing project");
    const reviewer = await createBuilder(db, "Review team");
    await db.builderProfile.update({ where: { userId: reviewer.id }, data: { isAdmin: true } });
    const { signedMessages } = await installWallet(page.context(), nacl.sign.keyPair());
    await builder.signIn(page);
    const { searches, choices } = observeImports(page, origin);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const checkWidth = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    };
    await page.goto("/builder");
    await page.getByRole("link", { name: "Import from Store" }).click();
    await button("Connect wallet").click();
    await page.getByRole("button", { name: walletName + " Detected" }).click();
    await page.getByRole("button", { name: /DegenMerge/ }).waitFor();
    expect(searches).toEqual(["all"]);
    await page.screenshot({ path: info.outputPath("discovery.png") });
    await page.setViewportSize({ width: 360, height: 800 });
    await checkWidth();
    await expect(page.getByLabel("Find by App NFT address")).toBeHidden();
    await page.getByText("More options", { exact: true }).click();
    await page.getByLabel("Find by App NFT address").fill("invalid");
    await button("Look up").click();
    await expect(page.getByRole("alert").filter({ hasText: "Check the App NFT" })).toBeVisible();
    await page.getByRole("button", { name: /DegenMerge/ }).click();
    const privatePage = page.getByRole("radio", { name: "Private", exact: true });
    await expect(privatePage).toBeChecked();
    await page.getByRole("radio", { name: "Public in Explore" }).check();
    await checkWidth();
    await button("Review import").click();
    await expect(page.getByText("Public in Explore", { exact: true })).toBeVisible();
    await expect(button("Sign and submit")).toBeEnabled();
    await checkWidth();
    const sign = button("Sign and submit");
    await sign.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect(sign).toBeInViewport({ ratio: 1 });
    await sign.click({ trial: true, position: { x: 45, y: 38 } });
    await page.screenshot({ path: info.outputPath("mobile-review.png") });
    expect(signedMessages).toHaveLength(0);
    expect(await db.appProject.count({ where: { ownerId: builder.id } })).toBe(1);
    await sign.click();
    await expect(page.getByRole("heading", { name: /In review.*Private/ })).toBeVisible({ timeout: 12_000 });
    await expect(page.getByRole("status").filter({ hasText: "stays private even after approval" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to My apps" })).toHaveAttribute("href", "/builder");
    expect(signedMessages).toHaveLength(1);
    expect(new TextDecoder().decode(signedMessages[0])).toContain("publicly in Explore");
    await checkWidth();
    const imported = await db.appProject.findFirstOrThrow({
      where: { ownerId: builder.id, name: "DegenMerge" }, include: { storeLink: true, releases: true },
    });
    expect(imported.description).toBe("Synthetic DegenMerge test listing.");
    expect(imported.storeLink).toMatchObject({ status: "PENDING", isPublic: false });
    await expect(page.getByRole("link", { name: "Open project" })).toHaveAttribute("href", "/builder/apps/" + imported.slug);
    expect(imported.androidPackageName).toBe(imported.storeLink!.packageName);
    expect(imported.releases).toHaveLength(0);
    expect(imported.approvedSignerSha256).toBeNull();
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.getByRole("link", { name: "Import another app" }).click();
    await page.getByText("More options", { exact: true }).click();
    await page.getByLabel("Find by App NFT address").fill(imported.storeLink!.appMint);
    await button("Look up").click();
    await expect(page.getByRole("button", { name: /Seeker Quiet/ })).toHaveCount(0);
    await page.getByRole("button", { name: /DegenMerge/ }).click();
    await expect(page.getByRole("link", { name: "Open project" })).toBeVisible();
    await button("All results").click();
    await button("Wallet").click();
    expect(searches).toEqual(["all", "invalid", "all", imported.storeLink!.appMint]);
    await button("Find my apps").click();
    await page.getByRole("button", { name: /Seeker Quiet/ }).click();
    await expect(privatePage).toBeChecked();
    await page.getByRole("radio", { name: /Existing project/ }).check();
    await button("Review import").click();
    await button("Sign and submit").click();
    await page.getByRole("link", { name: "Open project" }).click();
    const panel = page.getByRole("region", { name: "Store connection" });
    await expect(panel).toContainText("In review");
    await expect(panel).toContainText("v1.3.1");
    expect(signedMessages).toHaveLength(2);
    expect(choices).toEqual([
      { action: "prepare", visibility: "PUBLIC" }, { action: "submit", visibility: "PUBLIC" },
      { action: "prepare", visibility: "PRIVATE" }, { action: "submit", visibility: "PRIVATE" },
    ]);
    expect(new TextDecoder().decode(signedMessages[1])).toContain("private feedback only");
    expect(await db.appProject.count({ where: { ownerId: builder.id } })).toBe(2);
    const existing = await db.appProject.findUniqueOrThrow({ where: { id: builder.projectId }, include: { storeLink: true } });
    expect(existing.name).toBe("Existing project");
    expect(existing.description).toBeNull();
    const admin = await other.newPage();
    await reviewer.signIn(admin);
    await admin.goto("/admin");
    await admin.getByRole("link", { name: "Store imports" }).click();
    const first = admin.getByRole("article", { name: imported.storeLink!.packageName });
    await first.getByText("I independently matched this App Collection to the published Android package.").click();
    await first.getByRole("button", { name: "Approve for feedback only" }).click();
    await expect(first).toHaveCount(0);
    const second = admin.getByRole("article", { name: existing.storeLink!.packageName });
    await second.getByText("I confirm this import should be declined.").click();
    await second.getByRole("button", { name: "Decline import" }).click();
    await expect(second).toHaveCount(0);
    await page.reload();
    await expect(panel).toContainText("Declined");
    await page.goto("/builder/apps/" + imported.slug);
    await expect(panel).toContainText("Connected");
    await expect(panel).toContainText("Private feedback page");
    await button("Disconnect Store").click();
    await button("Confirm disconnect").click();
    await expect(panel).toContainText("Disconnected");
    expect(await db.release.count({ where: { project: { ownerId: builder.id } } })).toBe(0);
  } finally {
    await other.close();
    await db.$disconnect();
  }
});

test("a verified publisher opens feedback explicitly and only the tester confirms a fix", async ({ baseURL, browser, page }, info) => {
  test.setTimeout(110_000);
  const { databaseUrl, origin } = localEnvironment(baseURL);
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  const other = await browser.newContext({ baseURL, viewport: { width: 375, height: 812 } });
  try {
    await localBrowser(page.context(), origin);
    await localBrowser(other, origin);
    const builder = await createBuilder(db, "Existing project");
    const tester = await createBuilder(db, "Second account");
    const cover = await sharp("public/images/aster-valley.svg").png().toBuffer();
    const icon = await sharp("public/images/seeker-coast.webp").resize(160, 160).png().toBuffer();
    for (const context of [page.context(), other]) {
      await context.route("https://r2.solanaappstore.com/*", route => {
        expect(route.request().headers().referer).toBeUndefined();
        return route.fulfill({ contentType: "image/png", body: route.request().url().endsWith("/icon.png") ? icon : cover });
      });
    }
    const key = nacl.sign.keyPair();
    const { signedMessages } = await installWallet(page.context(), key);
    await builder.signIn(page);
    const discovery = await page.request.post("/api/builder/store-import", {
      headers: { origin }, data: { action: "search", wallet: bs58.encode(key.publicKey) },
    });
    expect(discovery.ok()).toBe(true);
    const { appMint, packageName } = (await discovery.json()).apps.find((app: { name: string }) => app.name === "Orchid Run");
    const target = new URLSearchParams({ appMint, packageName });
    const handoff = "/builder/import?" + target;
    const lookup = async () => (await page.request.get("/api/store-feedback/page?" + target)).json();
    const { searches } = observeImports(page, origin);
    await page.goto(handoff);
    await expect(page.getByText("Set up feedback for", { exact: false })).toContainText(packageName);
    const click = async (name: string) => page.getByRole("button", { name, exact: true }).click();
    await click("Connect wallet");
    await click(walletName + " Detected");
    await expect(page.getByRole("radio", { name: "Private", exact: true })).toBeChecked();
    expect(searches).toEqual([appMint]);
    await page.getByRole("radio", { name: "Public in Explore" }).check();
    await click("Review import");
    expect(signedMessages).toHaveLength(0);
    await click("Sign and submit");
    await expect(page.getByRole("heading", { name: "Public in Explore" })).toBeVisible({ timeout: 12_000 });
    expect((await lookup()).liveId).toBeTruthy();
    await page.getByRole("link", { name: "Open project" }).click();
    const panel = page.getByRole("region", { name: "Store connection" });
    await expect(panel).toContainText("Public feedback page");
    const where = { liveId: (await lookup()).liveId };
    const refresh = () => page.waitForResponse(r => r.url().endsWith("/api/builder/store-import") &&
      r.request().postDataJSON().action === "refresh");
    const manual = refresh();
    await click("Refresh metadata");
    expect((await manual).ok()).toBe(true);
    await expect(page.getByRole("button", { name: "Refresh metadata", exact: true })).toBeEnabled();
    await db.storeLink.update({ where, data: { checkedAt: new Date(0), listingIcon: null } });
    const automatic = refresh();
    await page.reload();
    expect((await automatic).ok()).toBe(true);
    await expect(page.locator('img[src*="/icon.png"]')).toBeVisible();
    expect(await db.storeLink.findUnique({ where })).toMatchObject({
      listingIcon: "https://r2.solanaappstore.com/icon.png", isPublic: true, approvedBy: null,
    });
    expect(signedMessages).toHaveLength(1);
    await page.screenshot({ path: info.outputPath("store-metadata.png") });
    await click("Make private");
    await click("Confirm private");
    await expect(panel).toContainText("Private feedback page", { timeout: 12_000 });
    await expect(panel.getByText("Add to your game")).toHaveCount(0);
    const projectUrl = page.url();
    expect(await lookup()).toEqual({ appMint, packageName, liveId: null });
    await page.goto(handoff);
    await expect(page).toHaveURL(projectUrl);
    await click("Make public");
    await click("Confirm public");
    await expect(panel).toContainText("Public feedback page");
    const path = await panel.getByRole("link", { name: "Open conversations" }).getAttribute("href");
    if (!path?.startsWith("/live/")) throw new Error("Missing Live path");
    await expect(panel.getByRole("button", { name: "Copy permanent link" })).toBeVisible();
    expect(await lookup()).toEqual({ appMint, packageName, liveId: path.slice(6) });
    await panel.getByText("Add to your game").click();
    await expect(panel.locator("pre")).toContainText("UnityEngine.Application.version");
    await expect(panel.locator("pre")).toContainText(path);
    await panel.getByLabel("Feedback type").selectOption("IDEA");
    await expect(panel.locator("pre")).toContainText("type=IDEA");
    await panel.locator("pre").scrollIntoViewIfNeeded();
    await panel.screenshot({ path: info.outputPath("game-panel.png") });
    await page.goto(handoff);
    await expect(page).toHaveURL(origin + path);
    const visitor = await other.newPage();
    await visitor.goto(handoff);
    await expect(visitor).toHaveURL(url => url.pathname === "/sign-in" && url.searchParams.get("returnTo") === handoff);
    const listing = await db.storeLink.update({ where: { liveId: path.slice(6) }, data: { checkedAt: new Date(0) } });
    await visitor.goto("/explore");
    await visitor.getByRole("link", { name: "Store apps", exact: true }).click();
    await visitor.getByRole("searchbox", { name: "Search by app name or package" }).fill(listing.packageName);
    await visitor.getByRole("button", { name: "Search", exact: true }).click();
    const card = visitor.locator(`a[href="${path}"]`);
    await expect(card.locator('img[src*="/banner.png"]')).toBeVisible();
    await expect(card).toContainText("Give private feedback");
    await expect(card).not.toContainText(listing.packageName);
    await expect(visitor.getByRole("heading", { name: "Search results", exact: false })).toBeVisible();
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await visitor.screenshot({ path: info.outputPath("explore-store.png"), fullPage: true });
    await card.click();
    const login = visitor.getByRole("link", { name: "Sign in to give feedback" });
    await expect(login).toHaveAttribute("href", "/sign-in?returnTo=" + encodeURIComponent(path));
    await expect(visitor.getByText("Play the latest version of Orchid Run.")).toBeVisible();
    await visitor.getByText("Store screenshots", { exact: true }).click();
    await expect(visitor.locator('img[src*="/landscape.png"]').first()).toBeVisible();
    await visitor.getByRole("button", { name: "View screenshot 1 full screen" }).click();
    const viewer = visitor.getByRole("dialog", { name: "Screenshot viewer" });
    await expect(viewer.getByRole("img", { name: "Store screenshot 1" })).toBeVisible();
    await visitor.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(visitor.getByRole("link", { name: "Get it on Dapport" })).toHaveAttribute("href", "https://dapport.app/apps/orchid-run");
    await visitor.screenshot({ path: info.outputPath("dapport-link.png") });
    await page.goto("/explore?view=store&q=" + listing.packageName);
    await expect(page.locator(`a[href="${path}"]`)).toContainText("Live on the Store");
    await expect(page).toHaveTitle(/Store app feedback/);
    await page.screenshot({ path: info.outputPath("explore-desktop.png"), fullPage: true });
    const gamePath = path + "?version=1.2%2Btest+5&type=IDEA";
    await visitor.goto(gamePath + "&wallet=untrusted&title=ignore");
    await expect(login).toHaveAttribute("href", "/sign-in?returnTo=" + encodeURIComponent(gamePath));
    await login.click();
    await expect(visitor.getByText("Continue to Store feedback").first()).toBeVisible();
    await tester.signIn(visitor, new URL(visitor.url()).searchParams.get("returnTo")!);
    await expect(visitor.getByLabel("Installed version (optional)")).toHaveValue("1.2+test 5");
    await expect(visitor.getByLabel("Type", { exact: true })).toHaveValue("IDEA");
    await expect(visitor.getByLabel("Title", { exact: true })).toHaveValue("");
    await expect(visitor.getByRole("button", { name: "Send feedback" })).toBeVisible();
    await visitor.screenshot({ path: info.outputPath("from-game.png"), fullPage: true });
    await visitor.getByLabel("Type", { exact: true }).selectOption("BUG");
    const fill = (name: string, value: string) => visitor.getByLabel(name, { exact: true }).fill(value);
    await fill("Title", "Crashes after the tutorial");
    await fill("Description", "Returning to the main menu closes the game on my phone.");
    await fill("Installed version (optional)", "1.3.0");
    const buffer = await sharp({ create: { width: 240, height: 160, channels: 3, background: "#73ebde" } }).png().toBuffer();
    await visitor.locator('input[type="file"]').setInputFiles({ name: "test.png", mimeType: "image/png", buffer });
    await visitor.getByRole("button", { name: "Send feedback" }).click();
    await expect(visitor.getByText("Crashes after the tutorial")).toBeVisible();
    const subscription = visitor.getByRole("checkbox", { name: "Email me about updates to this thread" });
    await expect(subscription).not.toBeChecked();
    await subscription.check();
    await expect(subscription).toBeEnabled();
    await expect(subscription).toBeChecked();
    await subscription.uncheck();
    await expect(subscription).toBeEnabled();
    await expect(subscription).not.toBeChecked();
    await expect(visitor.getByRole("status").filter({ hasText: "Email updates off." })).toBeVisible();
    // An inbox opened the next day should show pending actions without
    // requiring the publisher to visit every Store app first.
    await db.storeLink.update({ where, data: { checkedAt: new Date(0) } });
    const checkedInbox = page.waitForResponse(r => r.url().endsWith("/api/live/inbox"));
    await page.goto("/builder");
    expect(await (await checkedInbox).json()).toEqual({ refreshed: true });
    const activity = page.getByRole("link", { name: "Store feedback for Orchid Run" });
    await expect(activity).toContainText("1 unread");
    await expect(activity).toContainText("1 needs a reply");
    await activity.click();
    await expect(page.getByText("1.3.0", { exact: true })).toBeVisible();
    await expect.poll(async () => (await db.storeThread.findFirstOrThrow({
      where: { projectId: listing.projectId },
    })).unreadAt).toBeNull();
    await expect(page.getByText("Your turn", { exact: true })).toBeVisible();
    const imagePath = await page.getByRole("link", { name: /View screenshot/ }).getAttribute("href");
    if (!imagePath?.startsWith("/api/live/")) throw new Error("Missing screenshot");
    const screenshot = await page.request.get(imagePath);
    expect(screenshot.status()).toBe(200);
    expect(screenshot.headers()["content-type"]).toBe("image/webp");
    expect(screenshot.headers()["cache-control"]).toContain("no-store");
    await page.getByLabel("Reply", { exact: true }).fill("Thanks! Does it also happen after restarting the game?");
    await click("Send reply");
    await expect(page.getByText(/Thanks! Does/)).toBeVisible();
    await click("Request retest");
    await expect(page.getByText(/Retest requested for/)).toBeVisible();
    await page.screenshot({ path: info.outputPath("publisher-live.png"), fullPage: true });
    await db.storeLink.update({ where, data: { checkedAt: new Date(0) } });
    await visitor.goto("/tester");
    await expect(visitor.getByRole("link", { name: "Orchid Run" })).toContainText("1 ready to retest");
    await expect(visitor.getByRole("link", { name: "Orchid Run" })).toContainText("1 unread");
    await visitor.screenshot({ path: info.outputPath("tester-dashboard.png"), fullPage: true });
    await visitor.goto("/tester/feedback");
    await visitor.getByRole("link", { name: "Orchid Run" }).click();
    await expect(visitor.getByText(/Thanks! Does/)).toBeVisible();
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(visitor.getByRole("button", { name: "Confirm fix" })).toBeInViewport();
    await visitor.screenshot({ path: info.outputPath("tester-live.png"), fullPage: true });
    await visitor.getByRole("button", { name: "Still broken" }).click();
    await expect(visitor.getByText(/Still happening on Store build/)).toBeVisible();
    await page.goto("/builder");
    await expect(activity).toContainText("1 unread");
    await expect(activity).toContainText("1 needs a reply");
    await activity.click();
    await page.getByText(/Still happening on Store build/).scrollIntoViewIfNeeded();
    await expect(page.getByText("Unread", { exact: true })).toHaveCount(0);
    await page.goto("/builder");
    await expect(activity).not.toContainText("unread");
    await expect(activity).toContainText("1 needs a reply");
    await activity.click();
    await click("Request retest");
    await expect(page.getByText(/Retest requested for/)).toBeVisible();
    await visitor.reload();
    await visitor.getByRole("button", { name: "Confirm fix" }).click();
    await expect(visitor.getByText("Fixed", { exact: true })).toBeVisible();
    await visitor.goto(gamePath);
    await expect(visitor.getByLabel("Title", { exact: true })).toBeVisible();
    await expect(visitor.getByLabel("Type", { exact: true })).toHaveValue("IDEA");
    expect(await db.storeThread.count({ where: { projectId: listing.projectId } })).toBe(1);
    await page.goto("/builder");
    await expect(activity).toContainText("1 fix confirmed");
    await expect(activity).toContainText("1 unread");
    await expect(activity).not.toContainText("needs a reply");
    await page.screenshot({ path: info.outputPath("builder-dashboard.png"), fullPage: true });
    await page.goto("/builder/feedback");
    await expect(page.getByRole("link", { name: "Orchid Run" })).toContainText("1 fix confirmed");
    await page.screenshot({ path: info.outputPath("builder-feedback.png"), fullPage: true });
    await page.goto(projectUrl);
    await click("Make private");
    await click("Confirm private");
    await expect(panel).toContainText("Private feedback page");
    await expect(panel.getByText("Add to your game")).toHaveCount(0);
    await visitor.reload();
    await expect(visitor.getByText(/New feedback is paused/)).toBeVisible();
    expect(await lookup()).toEqual({ appMint, packageName, liveId: null });
    await expect(visitor.getByRole("link", { name: "Get it on Dapport" })).toHaveCount(0);
    await expect(visitor.getByRole("form", { name: "New feedback" })).toHaveCount(0);
    await other.clearCookies();
    await visitor.goto("/explore?view=store&q=" + listing.packageName);
    await expect(visitor.getByRole("heading", { name: "No matching Store apps" })).toBeVisible();
    await expect(card).toHaveCount(0);
    await visitor.goto(path);
    await expect(visitor.getByText("Crashes after the tutorial")).toHaveCount(0);
    expect((await visitor.request.get(imagePath)).status()).toBe(404);

    await click("Make unlisted");
    await click("Confirm unlisted");
    await expect(panel).toContainText("Unlisted feedback page");
    const shared = panel.locator('a[href^="http"]').filter({ hasText: "/live/" });
    const address = async () => new URL((await shared.getAttribute("href"))!).pathname;
    const first = await address();
    expect(first).not.toBe(path);
    await visitor.goto(first);
    await expect(login).toBeVisible();
    expect((await lookup()).liveId).toBeNull();
    await click("Rotate link");
    await click("Confirm rotation");
    await expect.poll(address).not.toBe(first);
    const second = await address();
    await visitor.reload();
    await expect(login).toHaveCount(0);
    await visitor.goto(second);
    await expect(login).toBeVisible();
    await click("Make private");
    await click("Confirm private");
    await expect(panel).toContainText("Private feedback page");
    await visitor.reload();
    await expect(login).toHaveCount(0);
    await panel.getByLabel("Invitation label").fill("Playtest");
    await click("Create invitation");
    await expect(panel.getByRole("button", { name: "Copy invitation link" })).toBeVisible();
    const invitation = new URL((await panel.locator("code").filter({ hasText: "/live/invite/" }).innerText())).pathname;
    await click("Done");
    await expect(panel.getByText("Playtest", { exact: true })).toBeVisible();
    await visitor.goto(invitation);
    await visitor.getByRole("link", { name: "Sign in to continue" }).click();
    await expect(visitor).toHaveURL(url => url.pathname === "/sign-in" && url.searchParams.get("returnTo") === invitation);
    const guest = await createBuilder(db, "Invited tester");
    await guest.signIn(visitor, invitation);
    await expect(visitor.getByRole("heading", { name: "Feedback for Orchid Run" })).toBeVisible();
    await expect(visitor.getByText("Playtest", { exact: true })).toHaveCount(0);
    await expect(visitor.getByRole("button", { name: "Accept invitation" })).toBeVisible();
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await visitor.screenshot({ path: info.outputPath("private-invitation.png"), fullPage: true });
    await visitor.getByRole("button", { name: "Accept invitation" }).click();
    await expect(visitor).toHaveURL(origin + path);
    await expect(visitor.getByText("Crashes after the tutorial")).toHaveCount(0);
    await visitor.goto("/tester");
    await visitor.getByRole("link", { name: "Orchid Run" }).click();
    await fill("Title", "Private playtest");
    await fill("Description", "The first tutorial needs a little more time.");
    await visitor.getByRole("button", { name: "Send feedback" }).click();
    await expect(visitor.getByText("Private playtest")).toBeVisible();
    await page.reload();
    await expect(panel).toContainText("Accepted");
    await panel.screenshot({ path: info.outputPath("private-store-panel.png") });
    await panel.getByRole("button", { name: "Revoke", exact: true }).click();
    await click("Confirm revoke");
    await expect(panel.getByText("Playtest", { exact: true })).toHaveCount(0);
    await visitor.reload();
    await expect(visitor.getByText(/New feedback is paused/)).toBeVisible();
    await expect(visitor.getByText("Private playtest")).toBeVisible();
    await expect(visitor.getByRole("button", { name: "Send feedback" })).toHaveCount(0);

    // A separate beta grant must not reopen the revoked Store invitation.
    const build = await db.release.create({ data: {
      projectId: listing.projectId, createdById: builder.id, versionName: "1.4.0", versionCode: 15,
      changelog: "New tutorial", accessPolicy: { create: { requireInviteAcceptance: true } },
      enrollments: { create: { userId: guest.id, source: "RETEST" } },
      buildAsset: { create: {
        storageKey: "phase11/" + listing.projectId, bucket: "test", originalFileName: "preview.apk",
        contentType: "application/vnd.android.package-archive", fileSizeBytes: 123n, sha256Checksum: "a".repeat(64),
        validatedAt: new Date(), hasApkSignature: true,
      } },
      feedbackReports: { create: {
        userId: guest.id, title: "Beta-only report", description: "A menu freezes on beta", type: "BUG", severity: "NONE",
      } },
    } });
    await visitor.goto("/tester");
    const mixed = visitor.getByRole("article").filter({ hasText: "Orchid Run" });
    await expect(mixed).toHaveCount(1);
    await expect(mixed.locator('a[href="/tester/releases/' + build.id + '"]')).toBeVisible();
    await expect(mixed.getByRole("link", { name: "Beta feedback" })).toHaveAttribute("href", /^\/tester\/feedback#/);
    await expect(mixed.getByRole("link", { name: "Store feedback for Orchid Run" })).toHaveAttribute("href", path);
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await visitor.screenshot({ path: info.outputPath("mixed-tester.png"), fullPage: true });
    await mixed.getByRole("link", { name: "Store feedback for Orchid Run" }).click();
    await expect(visitor.getByText("Private playtest")).toBeVisible();
    await expect(visitor.getByRole("button", { name: "Send feedback" })).toHaveCount(0);
    await visitor.goto("/tester/feedback");
    await expect(visitor.getByText("Beta-only report")).toBeVisible();
    await expect(visitor.getByRole("link", { name: "Orchid Run", exact: true })).toHaveAttribute("href", path);
    await expect(visitor.getByRole("link", { name: /Orchid Run · 1\.4\.0/ })).toHaveAttribute("href", "/tester/releases/" + build.id);
    await visitor.screenshot({ path: info.outputPath("mixed-tester-feedback.png"), fullPage: true });
    await page.goto("/builder");
    const app = page.getByRole("article").filter({ hasText: "Orchid Run" });
    await expect(app).toContainText("1.4.0");
    await expect(app.getByRole("link", { name: "Store feedback for Orchid Run" })).toHaveAttribute("href", path);
    await page.screenshot({ path: info.outputPath("mixed-builder.png"), fullPage: true });
    await page.goto("/builder/feedback");
    await expect(page.getByRole("heading", { name: "Beta-only report" })).toBeVisible();
    await page.screenshot({ path: info.outputPath("mixed-feedback.png"), fullPage: true });
  } finally {
    await other.close();
    await db.$disconnect();
  }
});
