import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import bs58 from "bs58";
import sharp from "sharp";
import { confirmAction, connectionToken, createBuilder, createMcp, localBrowser, localEnvironment } from "../fixtures/ai-mcp";

test.skip(process.env.REVIEW_STORE_IMPORT !== "true", "Requires the isolated Store provider fixture");
test.use({ trace: "off", screenshot: "off", video: "off", serviceWorkers: "block" });

test("Store MCP: separate feedback, reviewed reply and direct retest with tester confirmation", async ({ baseURL, browser, page }, info) => {
  test.setTimeout(120_000);
  const { databaseUrl, origin } = localEnvironment(baseURL);
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  const other = await browser.newContext({ baseURL, viewport: { width: 375, height: 812 } });
  const clients: ReturnType<typeof createMcp>[] = [];
  try {
    await localBrowser(page.context(), origin);
    await localBrowser(other, origin);
    const builder = await createBuilder(db, "Studio project");
    const tester = await createBuilder(db, "Tester project");
    const { projectId } = builder;
    const randomKey = () => bs58.encode(randomBytes(32));
    const now = new Date();
    const versionCode = 16;
    const address = "test.pilot.store" + randomBytes(6).toString("hex");
    const link = await db.storeLink.create({ data: {
      ownerId: builder.id, projectId, appMint: randomKey(), wallet: randomKey(), packageName: address,
      approvedAt: now, checkedAt: now, revision: randomUUID(), authority: "metadata_update_authority",
      verifiedListing: true, isPublic: true, listingName: "Pilot Racing", status: "ACTIVE", versionCode,
      versions: { create: [15, 16].map(code => ({
        versionCode: code, versionName: "1." + code, firstSeenAt: now, lastSeenAt: now,
        listingMint: randomKey(), apkSha256: randomBytes(32).toString("hex"), certificateSha256: "a".repeat(64),
      })) },
    } });
    const webp = await sharp({ create: { width: 40, height: 60, channels: 3, background: "#77ffff" } }).webp().toBuffer();
    const earlier = new Date(now.getTime() - 1000);
    const seen = await db.storeThread.create({ data: {
      projectId, userId: tester.id, title: "Track preview", type: "IDEA", description: "Show the next track.",
      versionCode, lastAuthor: "TESTER", unreadAt: null, createdAt: earlier, updatedAt: earlier,
    } });
    const thread = await db.storeThread.create({ data: {
      projectId, userId: tester.id, title: "Blank race results", type: "BUG", description: "After a long race.",
      lastAuthor: "TESTER", unreadAt: now, notifyByEmail: false,
      installedVersion: "1.14", versionCode: 15, screenshot: { create: { webp: new Uint8Array(webp) } },
    } });
    const read = { projectId, threadId: thread.id };
    const target = { ...read, updatedAt: thread.updatedAt.toISOString() };
    const message = "Does it happen after every race?";
    const reply = { ...target, message };
    const path = "/live/" + link.liveId;
    async function connect(token: string) {
      const mcp = createMcp(origin, info.outputPath("unused-uploads"));
      clients.push(mcp);
      await mcp.connect(token);
      return mcp;
    }
    await builder.signIn(page);
    const old = await connect(await connectionToken(page, origin, { name: "Previous", days: 1, projectId, mode: "FULL", confirmFull: true }));
    await old.expectDenied("list_store_apps", {}, "STORE_SCOPE_REQUIRED");
    await old.expectDenied("get_store_feedback", { projectId, unreadOnly: true }, "STORE_SCOPE_REQUIRED");
    await page.goto("/builder/ai");
    await expect(page.getByText(/No Store access/)).toBeVisible();
    await expect(page.getByText(/Store replies and retest requests need your approval/)).toBeVisible();
    await page.getByLabel("App access").selectOption(projectId);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByText(/Includes Store feedback and screenshots/)).toBeVisible();
    await page.getByRole("button", { name: "Create token" }).click();
    const ask = await connect(await page.getByLabel("Connection token").inputValue());
    expect(await ask.call("get_connection", {})).toMatchObject({ mode: "ASK", scopes: expect.arrayContaining(["store"]) });
    const observer = await connect(await connectionToken(page, origin, {
      name: "Reader", days: 1, projectId, mode: "READ_ONLY", includeStore: true,
    }));
    expect(await observer.call("list_store_apps", {})).toMatchObject({
      apps: [{ name: "Pilot Racing", projectId, stale: false, unread: 1, needsReply: 2 }],
    });
    expect(await observer.call("get_feedback", { projectId })).toMatchObject({ feedback: [] });
    const detail = await observer.call("get_store_feedback", read);
    expect(detail).toMatchObject({
      currentVersion: { versionCode }, untrusted: true, threads: [{ threadId: thread.id, versionCode: 15,
        installedVersion: "1.14", status: "NEW", hasScreenshot: true, updatedAt: target.updatedAt, unread: true, needsReply: true }],
    });
    const privateFields = /"(?:unreadAt|lastAuthor|notifyByEmail|readAt|testerReadAt|testerUnread|userId)":/;
    expect(JSON.stringify(detail)).not.toMatch(privateFields);
    expect((await observer.storeImage(projectId, thread.id)).equals(webp)).toBe(true);
    const inbox = { projectId, needsReplyOnly: true, unreadOnly: false, limit: 1 };
    const first = await observer.call("get_store_feedback", inbox);
    expect(first).toMatchObject({
      summary: { total: 2, byStatus: { NEW: 2 } }, threads: [{ threadId: thread.id, unread: true }], nextCursor: expect.any(String),
    });
    expect(await observer.call("get_store_feedback", { ...inbox, cursor: first.nextCursor })).toMatchObject({
      summary: { total: 2 }, threads: [{ threadId: seen.id, unread: false, needsReply: true }], nextCursor: null,
    });
    const pending = { projectId, unreadOnly: true, needsReplyOnly: true };
    expect(await observer.call("get_store_feedback", pending)).toMatchObject({
      summary: { total: 1, byStatus: { NEW: 1 } }, threads: [{ threadId: thread.id }], nextCursor: null,
    });
    expect(await observer.call("get_store_feedback", { ...pending, status: "IN_PROGRESS" })).toMatchObject({
      summary: { total: 0 }, threads: [],
    });
    expect(await db.storeThread.findUniqueOrThrow({ where: { id: thread.id },
      select: { unreadAt: true, updatedAt: true } })).toEqual({ unreadAt: now, updatedAt: thread.updatedAt });
    await observer.expectDenied("reply_store_feedback", reply, "READ_ONLY");
    const proposal = await ask.call("reply_store_feedback", reply);
    expect(proposal).toMatchObject({ status: "PENDING", requiresHumanApproval: true });
    const count = () => db.storeMessage.count({ where: { threadId: thread.id } });
    expect(await count()).toBe(0);
    await confirmAction(page, origin, String(proposal.actionId), proposal.reviewUrl, async () => {
      await expect(page.getByRole("heading", { name: "Reply to Store feedback" })).toBeVisible();
      await expect(page.getByText(message, { exact: true })).toBeVisible();
      await expect(page.getByText(/Blank race results/)).toBeVisible();
      await expect(page.getByText("After a long race.", { exact: true })).toBeVisible();
      await expect(page.getByText("1.14", { exact: true })).toBeVisible();
      await page.screenshot({ path: info.outputPath("store-approval.png"), fullPage: true });
    });
    await expect(page).toHaveURL(origin + path);
    expect(await count()).toBe(1);
    expect(await ask.call("get_action", { actionId: proposal.actionId })).toMatchObject({ status: "COMPLETED" });
    const full = await connect(await connectionToken(page, origin, {
      name: "Direct", days: 1, projectId, mode: "FULL", confirmFull: true, includeStore: true,
    }));
    await full.expectDenied("reply_store_feedback", reply, "LIVE_CONFLICT");
    const latest = await full.call("get_store_feedback", read);
    expect(latest).toMatchObject({ threads: [{ unread: false, needsReply: false }] });
    expect(JSON.stringify(latest)).not.toMatch(privateFields);
    expect(await observer.call("get_store_feedback", { projectId, unreadOnly: true })).toMatchObject({
      summary: { total: 0 }, threads: [],
    });
    expect(await observer.call("get_store_feedback", { projectId, needsReplyOnly: true })).toMatchObject({
      summary: { total: 1 }, threads: [{ threadId: seen.id }],
    });
    expect(await observer.call("list_store_apps", {})).toMatchObject({ apps: [{ unread: 0, needsReply: 1 }] });
    const [report] = latest.threads as { updatedAt: string }[];
    const retest = { ...read, updatedAt: report.updatedAt, versionCode };
    await full.expectDenied("request_store_retest", { ...retest, versionCode: 15 }, "LIVE_CONFLICT");
    const done = await full.call("request_store_retest", retest);
    expect(done).toMatchObject({ status: "COMPLETED", requiresHumanApproval: false, url: origin + path });
    expect(await full.call("request_store_retest", retest)).toMatchObject({ actionId: done.actionId, replayed: true });
    expect(await count()).toBe(2);
    const player = await other.newPage();
    await tester.signIn(player, path);
    await expect(player.getByText(message, { exact: true })).toBeVisible();
    await player.getByRole("button", { name: "Confirm fix" }).click();
    await expect(player.getByText("Fixed", { exact: true })).toBeVisible();
    expect(await observer.call("get_store_feedback", { projectId, status: "FIXED" })).toMatchObject({
      summary: { total: 1, byStatus: { FIXED: 1 } },
      threads: [{ retestVersionCode: versionCode, status: "FIXED", unread: true, needsReply: false }],
    });
    await page.goto(path);
    await page.getByRole("link", { name: "To reply" }).click();
    await expect(page.getByText("Track preview", { exact: true })).toBeVisible();
    await expect(page.getByText("Blank race results", { exact: true })).toHaveCount(0);
    expect(await db.release.count({ where: { projectId } })).toBe(0);
    const stale = new Date(now.getTime() - 86_400_000);
    await db.storeLink.update({ where: { projectId }, data: { checkedAt: stale } });
    expect(await observer.call("list_store_apps", {})).toMatchObject({
      apps: [{ projectId, stale: true, unread: 0, needsReply: 0 }],
    });
    expect(await db.storeLink.findUniqueOrThrow({ where: { projectId }, select: { checkedAt: true } })).toEqual({ checkedAt: stale });
  } finally {
    await Promise.allSettled(clients.map(client => client.close()));
    await other.close();
    await db.$disconnect();
  }
});
