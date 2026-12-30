import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import sharp from "sharp";
import { confirmAction, connectionToken, createBuilder, createMcp, localBrowser, localEnvironment } from "../fixtures/ai-mcp";
import { apkFixture } from "../fixtures/apk";
import { hasAndroidSigner, withAndroidSigner } from "../fixtures/android-signer";

// The connection response contains a bearer token. Keep only explicit review screenshots.
test.use({ trace: "off", serviceWorkers: "block" });

test("AI Connect: private APK publication and tester retest require browser approval", async ({
  baseURL, browser, page,
}, testInfo) => {
  test.setTimeout(180_000);
  const { databaseUrl, origin, storageOrigin, bucket } = localEnvironment(baseURL);
  await localBrowser(page.context(), origin);
  const uploadDir = testInfo.outputPath("uploads");
  const mcp = createMcp(origin, uploadDir);
  const apk = apkFixture();
  await mkdir(uploadDir, { recursive: true });
  const icon = await sharp({ create: { width: 512, height: 512, channels: 3, background: "#168a78" } })
    .png().toBuffer();

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  try {
    const builder = await createBuilder(prisma, "Aster Trails");
    const { projectId, slug } = builder;
    await test.step("Sign in and connect the stdio client with a project token", async () => {
      await builder.signIn(page);
      await mcp.connect(await connectionToken(page, origin, {
        name: "Playwright MCP", projectId, days: 7,
        scopes: ["feedback", "builds", "images", "private", "open", "profile", "invites", "replies"],
      }));
    });

    async function approve(tool: "publish_build" | "request_retest", input: Record<string, unknown>,
      reviewText: string, checkPending: () => Promise<void>) {
      const proposal = await mcp.call(tool, { projectId, ...input });
      const { actionId, reviewUrl } = proposal;
      expect(proposal.requiresHumanApproval).toBe(true);
      if (typeof actionId !== "string" || typeof reviewUrl !== "string") throw new Error("Missing review details");
      expect(await mcp.call("get_action", { actionId })).toMatchObject({ actionId, tool, status: "PENDING" });
      await checkPending();

      await confirmAction(page, origin, actionId, reviewUrl, async () => {
        await expect(page.getByText(reviewText, { exact: true })).toBeVisible();
        for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 1000 }]) {
          await page.setViewportSize(viewport);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
          await page.screenshot({
            path: testInfo.outputPath(`review-${tool}-${viewport.width}.png`),
            fullPage: true, animations: "disabled", caret: "initial",
          });
        }
      }, checkPending);
      expect(await mcp.call("get_action", { actionId })).toMatchObject({ actionId, tool, status: "COMPLETED" });
    }

    const changelog = "Save a hiking route, then reopen it offline.";
    const { releaseId } = await mcp.call("upload_build", {
      projectId, filePath: await mcp.stage(projectId, "APK", "trails.apk", apk), changelog, visibility: "PRIVATE", maxUses: 2,
    });
    if (typeof releaseId !== "string" || !releaseId) throw new Error("Missing uploaded release ID");
    const build = { projectId, releaseId };
    const release = () => prisma.release.findUniqueOrThrow({
      where: { id: releaseId, projectId },
      select: {
        status: true, versionCode: true, versionName: true, changelog: true,
        buildAsset: { select: { bucket: true, validatedAt: true, sha256Checksum: true, fileSizeBytes: true } },
        accessPolicy: { select: { requireInviteAcceptance: true } }, betaListing: { select: { id: true } },
        inviteLinks: { select: { projectId: true, releaseId: true, maxUses: true } },
      },
    });
    await test.step("Publish only the validated private draft after confirmation", async () => {
      expect(await release()).toMatchObject({
        status: "DRAFT", versionCode: 42, versionName: "1.2.3", changelog, inviteLinks: [],
        buildAsset: { bucket, validatedAt: expect.any(Date), fileSizeBytes: BigInt(apk.length),
          sha256Checksum: createHash("sha256").update(apk).digest("hex") },
      });
      await approve("publish_build", { releaseId }, changelog, async () => {
        expect(await release()).toMatchObject({ status: "DRAFT", betaListing: null, inviteLinks: [] });
      });
      expect(await release()).toMatchObject({
        status: "PUBLISHED", betaListing: null, accessPolicy: { requireInviteAcceptance: true },
        inviteLinks: [{ ...build, maxUses: 2 }],
      });
      await expect(page).toHaveURL(`${origin}/builder/apps/${slug}/releases/${releaseId}`, { timeout: 30_000 });
    });

    await test.step("Upload an app icon through MCP", async () => {
      const filePath = await mcp.stage(projectId, "ICON", "icon.png", icon);
      const image = await mcp.call("upload_image", { projectId, kind: "ICON", filePath });
      expect(image).toMatchObject({ projectId, mediaId: expect.any(String), kind: "ICON" });
      expect(await prisma.projectMedia.findFirstOrThrow({ where: { projectId, kind: "ICON" } }))
        .toMatchObject({ id: image.mediaId, status: "READY", width: 512, height: 512 });
      expect(await mcp.call("list_apps", {})).toMatchObject({
        apps: [{ id: projectId, images: [{ id: image.mediaId, kind: "ICON" }] }],
      });
    });

    // Use the site's manual sharing fallback without writing a private link to the OS clipboard.
    await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { value: undefined }); });
    await page.getByRole("button", { name: "Copy invite link" }).click();
    const invite = new URL(await page.getByLabel(/Copy manually/).inputValue());
    expect(invite.origin).toBe(origin);
    expect(invite.pathname).toMatch(/^\/invite\/[^/]+$/);
    const tester = await browser.newContext({ baseURL: origin, serviceWorkers: "block" });
    try {
      await localBrowser(tester, origin);
      const guest = await tester.newPage();
      const title = "Offline route disappeared";
      const feedbackId = await test.step("Claim the link, retrieve the stored APK and submit a bug", async () => {
        await guest.goto(invite.pathname);
        const claimed = guest.waitForResponse(r =>
          new URL(r.url()).pathname === `/api/invites/${invite.pathname.split("/").pop()}/claim` &&
          r.request().method() === "POST");
        await guest.getByRole("button", { name: "Open beta access as guest" }).click();
        expect((await claimed).status()).toBe(200);
        await expect(guest.getByRole("link", { name: "Download APK" })).toBeVisible({ timeout: 30_000 });
        const download = await tester.request.get(`/api/downloads/${releaseId}`, { maxRedirects: 0 });
        expect(download.status()).toBe(307);
        const target = new URL(download.headers().location);
        expect(target.origin).toBe(storageOrigin);
        // MinIO can share the app's hostname. Do not send the tester's session cookie.
        const stored = await fetch(target, { redirect: "error", signal: AbortSignal.timeout(15_000) });
        expect(stored.status).toBe(200);
        expect(Buffer.from(await stored.arrayBuffer())).toEqual(apk);
        await guest.getByRole("button", { name: "Give feedback" }).click();
        await guest.getByRole("radio", { name: "Bug" }).check();
        await guest.getByLabel("Title", { exact: true }).fill(title);
        await guest.getByLabel("Description", { exact: true }).fill("The saved route is missing after restarting offline.");
        await guest.getByRole("button", { name: "Submit feedback", exact: true }).click();
        await expect(guest.getByRole("status").filter({ hasText: "Feedback sent to the builder" })).toBeVisible();
        const report = await prisma.feedbackReport.findFirstOrThrow({ where: { releaseId, title } });
        expect(await mcp.call("get_feedback", build)).toMatchObject({
          untrusted: true, feedback: [{ id: report.id, releaseId, title, status: "NEW" }],
        });
        return report.id;
      });

      await test.step("Confirm a retest on the accessible build and read the tester's verdict via MCP", async () => {
        const message = "Please retry after enabling offline maps.";
        const report = () => prisma.feedbackReport.findUniqueOrThrow({ where: { id: feedbackId } });
        await approve("request_retest", { releaseId, feedbackId, message, includeInvite: false }, message, async () => {
          expect(await report()).toMatchObject({ status: "NEW", targetReleaseId: null, builderReply: null });
        });
        expect(await report()).toMatchObject({
          status: "READY_TO_RETEST", targetReleaseId: releaseId, builderReply: message, retestInviteOffered: false,
        });
        await guest.goto("/tester/feedback");
        // Streamed pages can temporarily contain hidden copies of the conversation.
        await expect(guest.getByText(message, { exact: true }).filter({ visible: true })).toHaveCount(1);
        await guest.getByRole("button", { name: "Fixed", exact: true }).click();
        await expect(guest.getByRole("heading", { name: "Retest history" })).toBeVisible();
        expect(await mcp.call("get_feedback", build)).toMatchObject({
          feedback: [{ id: feedbackId, status: "FIXED", retests: [{ releaseId, fixed: true }] }],
        });
      });
    } finally {
      await tester.close();
    }

    if (hasAndroidSigner) await test.step("Submit a signed public APK to moderation without approving it", async () => {
      const { id: second } = await prisma.appProject.create({ data: {
        ownerId: builder.id, name: "Public Trails", publisherName: "Aster Labs", slug: slug + "-public",
      } });
      const publicMcp = createMcp(origin, uploadDir);
      async function token(scopes: string[]) {
        return connectionToken(page, origin, { name: "Submission", projectId: second, days: 1, scopes });
      }
      try {
        await publicMcp.connect(await token(["builds", "images", "open"]));
        const iconPath = await publicMcp.stage(second, "ICON", "icon.png", icon);
        const image = await publicMcp.call("upload_image", { projectId: second, kind: "ICON", filePath: iconPath });
        const filePath = await withAndroidSigner(sign => publicMcp.stage(second, "APK", "public.apk", sign(true).path));
        const draft = await publicMcp.call("upload_build", {
          projectId: second, filePath, changelog, visibility: "PUBLIC",
          category: "GAMES", testingFocus: "Test offline routes", requireVerifiedSeeker: true,
        });
        if (typeof draft.releaseId !== "string") throw new Error("Missing public draft");
        const target = { projectId: second, releaseId: draft.releaseId };
        const denied = await page.request.post("/api/ai/publish_build", {
          headers: { Authorization: "Bearer " + await token(["private"]) }, data: target,
        });
        expect(denied.status()).toBe(403);
        const request = await publicMcp.call("publish_build", target);
        await page.goto(String(request.reviewUrl));
        await expect(page.getByText("Verified Seeker Genesis Token", { exact: true })).toBeVisible();
        await expect(page.getByText("Test offline routes", { exact: true })).toBeVisible();
        expect(await prisma.betaListing.count({ where: { releaseId: draft.releaseId } })).toBe(0);
        await page.getByLabel("I have reviewed this action").check();
        const response = page.waitForResponse(r => r.url() === origin + "/api/builder/ai/decide");
        await page.getByRole("button", { name: "Confirm action" }).click();
        expect((await response).status()).toBe(200);
        const listing = await prisma.betaListing.findUniqueOrThrow({ where: { releaseId: draft.releaseId } });
        expect(listing).toMatchObject({ review: "PENDING", mode: "PUBLIC", category: "GAMES", mediaIds: [image.mediaId] });
        expect(await publicMcp.call("list_builds", { projectId: second })).toMatchObject({
          builds: [{ id: draft.releaseId, listing: { review: "PENDING", mode: "PUBLIC" } }],
        });
      } finally { await publicMcp.close(); }
    });
  } finally {
    await Promise.all([mcp.close(), prisma.$disconnect()]);
  }
});
