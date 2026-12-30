import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test, type Page } from "@playwright/test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import bs58 from "bs58";
import { Client } from "pg";
import nacl from "tweetnacl";
import { connectionToken, createBuilder, createMcp, localBrowser, localEnvironment } from "../fixtures/ai-mcp";
import { installWallet, walletName } from "../fixtures/review-wallet";

test.skip(process.env.REVIEW_STORE_PAIR !== "true", "Requires two local builds and the disposable Dapport fixture");
test.use({ trace: "off", screenshot: "off", video: "off", serviceWorkers: "block" });

const dapport = "http://127.0.0.1:3183";
const listing = dapport + "/apps/hub-install-fixture";
const mint = "6ScDRj49NramqEAzXyEWg1h2rPBMthEUgbeNkpFEDEDu";
const pkg = "com.lololabs.hubfixture";
const fixtureId = "10000000-0000-4000-8000-000000000003";
const pgUrl = "postgresql://postgres:pilot-only-dapport@127.0.0.1:5449/";
const click = (p: Page, name: string) => p.getByRole("button", { name, exact: true }).click();

test("publisher studio to Store import, feedback, MCP retest, independent withdrawals", async ({ baseURL, browser, page }, info) => {
  test.setTimeout(125_000);
  const { databaseUrl, origin } = localEnvironment(baseURL);
  expect(databaseUrl).toBe(pgUrl + "seekerhub_phase8_migrations_test");
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  const sql = new Client({ connectionString: pgUrl + "postgres" });
  const mobile = await browser.newContext({ baseURL, viewport: { width: 375, height: 812 } });
  const mcp = createMcp(origin, info.outputPath("unused-uploads"));
  const app = await createBuilder(db, "Existing private game");
  const { projectId } = app;
  const consentId = "10000000-0000-4000-8000-000000000005";
  const consent = (status: "active" | "revoked") => sql.query(
    "UPDATE hub.distribution_consents SET status = $1 WHERE app_id = $2 AND id = $3 AND environment='local'", [status, fixtureId, consentId]);
  let wallet = "";
  try {
    await sql.connect();
    expect((await sql.query("SELECT id FROM hub.apps WHERE id = $1 AND app_mint = $2 AND package_name = $3 AND source_snapshot->>'fixture'='true'",
      [fixtureId, mint, pkg])).rowCount).toBe(1);
    expect((await sql.query("SELECT id FROM hub.distribution_consents WHERE app_id=$1 AND id=$2 AND environment='local' AND status='active'",
      [fixtureId, consentId])).rowCount).toBe(1);
    const key = nacl.sign.keyPair();
    const publicKey = bs58.encode(key.publicKey);
    const assigned = await sql.query("UPDATE hub.publisher_wallets SET wallet_address = $1 WHERE id = $2 AND wallet_address = $3",
      [publicKey, "10000000-0000-4000-8000-000000000002", "6".repeat(32)]);
    expect(assigned.rowCount).toBe(1);
    wallet = publicKey;
    for (const context of [page.context(), mobile]) {
      await localBrowser(context, origin, dapport);
    }
    const { signedMessages } = await installWallet(page.context(), key);
    const tester = await createBuilder(db, "Tester");
    await db.builderProfile.update({ where: { userId: app.id }, data: { maxProjects: 1 } });
    await db.appProject.update({ where: { id: projectId }, data: { androidPackageName: pkg } });
    const beta = await db.release.create({ data: {
      projectId, createdById: app.id, versionCode: 14, versionName: "1.3.1", changelog: "Private",
      accessPolicy: { create: { requireInviteAcceptance: true } },
      buildAsset: { create: { storageKey: randomUUID(), bucket: "test", originalFileName: "private.apk",
        contentType: "application/vnd.android.package-archive", fileSizeBytes: 123n, sha256Checksum: "f".repeat(64) } },
    }, include: { buildAsset: true, accessPolicy: true } });

    await app.signIn(page);
    await page.goto(dapport + "/publisher");
    await click(page, "Connect wallet");
    await click(page, "Manage app Hub Install Fixture");
    const setup = page.getByRole("link", { name: "Set up feedback" });
    await expect(setup).toHaveAttribute("href", origin + "/builder/import?appMint=" + mint + "&packageName=" + pkg);
    await page.screenshot({ path: info.outputPath("studio.png") });
    const opening = page.context().waitForEvent("page");
    await setup.click();
    const builder = await opening;
    await click(builder, "Connect wallet");
    await click(builder, walletName + " Detected");
    await expect(builder.getByRole("radio", { name: "Private", exact: true })).toBeChecked();
    await click(builder, "Review import");
    await click(builder, "Sign and submit");
    await builder.getByRole("link", { name: "Open project" }).click();
    const panel = builder.getByRole("region", { name: "Store connection" });
    await expect(panel).toContainText("Private feedback page", { timeout: 12_000 });
    expect(signedMessages).toHaveLength(2);
    expect(await db.storeLink.findUnique({ where: { projectId } })).toMatchObject({
      status: "ACTIVE", approvedBy: null, isPublic: false,
    });
    const visitor = await mobile.newPage();
    const feedback = visitor.getByRole("link", { name: "Send feedback" });
    async function viewListing() {
      const result = visitor.waitForResponse(r => r.url().startsWith(dapport + "/api/v1/integrations/seekerhub/page?"));
      await visitor.goto(listing);
      return (await result).json();
    }
    expect(await viewListing()).toMatchObject({ enabled: true, liveId: null });
    await expect(feedback).toHaveCount(0);
    await click(builder, "Make public");
    await click(builder, "Confirm public");
    await expect(panel).toContainText("Public feedback page");
    const { liveId } = await db.storeLink.findUniqueOrThrow({ where: { projectId } });
    await page.bringToFront();
    // Chromium headless keeps background tabs visible. Trigger the same return event.
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    const manage = page.getByRole("link", { name: "Manage feedback" });
    await expect(manage).toHaveAttribute("href", origin + "/builder/import?appMint=" + mint + "&packageName=" + pkg);
    expect(await viewListing()).toMatchObject({ enabled: true, liveId });
    const path = "/live/" + liveId;
    await expect(feedback).toHaveAttribute("href", origin + path);
    await feedback.scrollIntoViewIfNeeded();
    await visitor.screenshot({ path: info.outputPath("listing.png") });
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const arrival = mobile.waitForEvent("page");
    await feedback.click();
    const player = await arrival;
    await expect(player.getByRole("heading", { name: "Hub Install Fixture" })).toBeVisible();
    await expect(player.getByRole("link", { name: "Sign in to give feedback" })).toHaveAttribute(
      "href", "/sign-in?returnTo=" + encodeURIComponent(path));
    const back = player.getByRole("link", { name: "Get it on Dapport" });
    await expect(back).toHaveAttribute("href", "https://dapport.app/apps/hub-install-fixture");
    await player.screenshot({ path: info.outputPath("live.png") });
    if (process.env.REVIEW_STORE_PHONE === "true") {
      // The operator owns the two temporary USB mappings. Never change device state here.
      test.setTimeout(300_000);
      const usb = async () => (await promisify(execFile)("adb", ["reverse", "--list"])).stdout;
      expect(await usb()).toContain("tcp:3183 tcp:3183");
      expect(await usb()).toContain("tcp:3100 tcp:3100");
      console.log("Public phone check ready:", listing);
      await expect.poll(usb, { intervals: [2000], timeout: 210_000 }).not.toContain("tcp:3183 tcp:3183");
    }
    await tester.signIn(player, path);
    await player.getByLabel("Title", { exact: true }).fill("Pilot menu bug");
    await player.getByLabel("Description", { exact: true }).fill("The menu closes when I return from settings.");
    await click(player, "Send feedback");
    await expect(player.getByText("Pilot menu bug")).toBeVisible();

    await mcp.connect(await connectionToken(builder, origin, {
      name: "Local pilot", projectId, days: 1, mode: "FULL", confirmFull: true, includeStore: true,
    }));
    const first = async () => {
      const result = await mcp.call("get_store_feedback", { projectId });
      return (result.threads as { threadId: string; updatedAt: string; status: string }[])[0];
    };
    const { threadId, updatedAt } = await first();
    await mcp.call("reply_store_feedback", { projectId, threadId, updatedAt, message: "Thanks, please check the menu again." });
    await mcp.call("request_store_retest", { projectId, threadId, updatedAt: (await first()).updatedAt, versionCode: 14 });
    await player.reload();
    await click(player, "Confirm fix");
    await expect(player.getByText("Fixed", { exact: true })).toBeVisible();
    expect((await first()).status).toBe("FIXED");
    await consent("revoked");
    expect((await visitor.request.get(listing)).status()).toBe(404);
    await player.reload();
    await expect(player.getByText("Fixed", { exact: true })).toBeVisible();
    await expect(back).toHaveCount(0);
    await consent("active");
    await click(builder, "Make private");
    await click(builder, "Confirm private");
    await expect(panel).toContainText("Private feedback page");
    expect(await viewListing()).toMatchObject({ enabled: true, liveId: null });
    await expect(feedback).toHaveCount(0);
    expect(await db.appProject.count({ where: { ownerId: app.id } })).toBe(1);
    expect(await db.release.findMany({ where: { projectId }, include: { buildAsset: true, accessPolicy: true } })).toEqual([beta]);
    expect(await db.testerAccess.count({ where: { projectId } })).toBe(0);
  } finally {
    await mcp.close();
    if (wallet) {
      await consent("active");
      await sql.query("UPDATE hub.publisher_wallets SET wallet_address = $1 WHERE wallet_address = $2", ["6".repeat(32), wallet]);
    }
    await sql.end();
    await db.storeLink.updateMany({ where: { projectId, ownerId: app.id }, data: { isPublic: false, status: "REVOKED" } });
    await db.$disconnect();
    await mobile.close();
  }
});
