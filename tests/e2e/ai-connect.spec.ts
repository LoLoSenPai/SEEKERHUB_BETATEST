import { createHash, randomBytes, randomUUID } from "node:crypto";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test, type BrowserContext } from "@playwright/test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import sharp from "sharp";
import { apkFixture } from "../fixtures/apk";
import { hasAndroidSigner, withAndroidSigner } from "../fixtures/android-signer";

// The connection response contains a bearer token. Keep only explicit review screenshots.
test.use({ trace: "off", serviceWorkers: "block" });

function localEnvironment(baseURL?: string) {
  const { DATABASE_URL, S3_ENDPOINT, S3_BUCKET, BETTER_AUTH_URL, NEXT_PUBLIC_APP_URL } = process.env;
  if (process.env.RUN_INTEGRATION_TESTS !== "true" || !DATABASE_URL || !baseURL || !S3_ENDPOINT || !S3_BUCKET) {
    throw new Error("AI Connect requires an explicitly enabled local integration environment.");
  }
  const db = new URL(DATABASE_URL);
  const app = new URL(baseURL);
  const storage = new URL(S3_ENDPOINT);
  const loopback = (url: URL) => ["127.0.0.1", "localhost"].includes(url.hostname);
  const localHttp = (url: URL) => loopback(url) && url.protocol === "http:" && url.href === url.origin + "/";
  if (!loopback(db) || !["postgres:", "postgresql:"].includes(db.protocol) ||
      !/^\/[\w-]*test[\w-]*$/i.test(db.pathname) || db.search || db.hash ||
      !localHttp(app) || !localHttp(storage) ||
      [BETTER_AUTH_URL, NEXT_PUBLIC_APP_URL].some(url => !url || new URL(url).origin !== app.origin)) {
    throw new Error("Expected a disposable local test database, matching app/auth origins and local MinIO.");
  }
  return { databaseUrl: DATABASE_URL, origin: app.origin, storageOrigin: storage.origin, bucket: S3_BUCKET };
}

async function localBrowser(context: BrowserContext, origin: string) {
  const [a, b] = randomBytes(2);
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${a}.${b}` });
  await context.route("**/*", route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
}

function createMcp(origin: string, uploadDir: string) {
  // Resolve only at test runtime: the Next.js build does not install this package's dependencies.
  const entry = path.resolve("tools/seekerhub-mcp/index.mjs");
  const requireMcp = createRequire(entry);
  const { Client } = requireMcp("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = requireMcp("@modelcontextprotocol/sdk/client/stdio.js");
  const client = new Client({ name: "seekerhub-playwright", version: "1.0.0" });
  return {
    connect: (token: string) => client.connect(new StdioClientTransport({
      command: process.execPath, args: [entry],
      env: { SEEKERHUB_URL: origin, SEEKERHUB_TOKEN: token, SEEKERHUB_UPLOAD_DIR: uploadDir },
    })),
    close: () => client.close(),
    async call(name: string, args: Record<string, unknown>) {
      const result = await client.callTool({ name, arguments: args });
      // get_feedback appends a separate warning about untrusted content.
      const first = result.content?.[0];
      if (first?.type !== "text") throw new Error(`${name}: expected an MCP text result`);
      const data = JSON.parse(first.text) as Record<string, unknown>;
      if (result.isError) throw new Error(`${name}: ${data.code} (${data.error})`);
      return data;
    },
  };
}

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
  await writeFile(path.join(uploadDir, "trails.apk"), apk);
  await sharp({ create: { width: 512, height: 512, channels: 3, background: "#168a78" } })
    .png().toFile(path.join(uploadDir, "icon.png"));

  const id = randomUUID();
  const email = `e2e-ai-${id}@example.test`;
  const password = `Review-${id}-password`;
  const slug = `e2e-ai-${id}`;
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  try {
    const builder = await prisma.user.create({ data: {
      name: "E2E AI Builder", email, emailVerified: true, builderProfile: { create: {} },
    } });
    await prisma.account.create({ data: {
      userId: builder.id, accountId: builder.id, providerId: "credential", password: await hashPassword(password),
    } });
    const { id: projectId } = await prisma.appProject.create({ data: {
      ownerId: builder.id, name: "Aster Trails", publisherName: "Aster Labs", slug,
    } });

    await test.step("Sign in and connect the stdio client with a project token", async () => {
      const projectPath = `/builder/apps/${slug}`;
      await page.goto(`/sign-in?method=password&returnTo=${encodeURIComponent(projectPath)}`);
      await page.getByLabel("Email", { exact: true }).fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(projectPath), { timeout: 30_000 });
      const response = await page.request.post("/api/builder/ai/connections", {
        headers: { Origin: origin }, maxRedirects: 0,
        data: {
          name: "Playwright MCP", projectId, days: 7,
          scopes: ["feedback", "builds", "images", "private", "open", "profile", "invites", "replies"],
        },
      });
      expect(response.status()).toBe(200);
      const { token } = await response.json();
      await response.dispose();
      if (typeof token !== "string" || !token) throw new Error("Missing AI connection token");
      await mcp.connect(token);
    });

    async function approve(tool: "publish_build" | "request_retest", input: Record<string, unknown>,
      reviewText: string, checkPending: () => Promise<void>) {
      const proposal = await mcp.call(tool, { projectId, ...input });
      const { actionId, reviewUrl } = proposal;
      expect(proposal.requiresHumanApproval).toBe(true);
      if (typeof actionId !== "string" || typeof reviewUrl !== "string") throw new Error("Missing review details");
      expect(reviewUrl).toBe(`${origin}/builder/ai/${actionId}`);
      expect(await mcp.call("get_action", { actionId })).toMatchObject({ actionId, tool, status: "PENDING" });
      await checkPending();

      await page.goto(reviewUrl);
      const checked = page.getByLabel("I have reviewed this action");
      const confirm = page.getByRole("button", { name: "Confirm action" });
      await expect(checked).toBeVisible();
      await expect(checked).not.toBeChecked();
      await expect(confirm).toBeDisabled();
      await expect(page.getByText(reviewText, { exact: true })).toBeVisible();
      for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 1000 }]) {
        await page.setViewportSize(viewport);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({
          path: testInfo.outputPath(`review-${tool}-${viewport.width}.png`),
          fullPage: true, animations: "disabled", caret: "initial",
        });
      }
      await checked.check();
      await expect(confirm).toBeEnabled();
      await checkPending();
      const decision = page.waitForResponse(r =>
        r.url() === origin + "/api/builder/ai/decide" && r.request().method() === "POST");
      await confirm.click();
      expect((await decision).status()).toBe(200);
      expect(await mcp.call("get_action", { actionId })).toMatchObject({ actionId, tool, status: "COMPLETED" });
    }

    const changelog = "Save a hiking route, then reopen it offline.";
    const { releaseId } = await mcp.call("upload_build", {
      projectId, filePath: "trails.apk", changelog, visibility: "PRIVATE", maxUses: 2,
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
      const image = await mcp.call("upload_image", { projectId, kind: "ICON", filePath: "icon.png" });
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
        await expect(guest.getByText(message, { exact: true })).toBeVisible();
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
      await withAndroidSigner(async sign => {
        await copyFile(sign(true).path, path.join(uploadDir, "public.apk"));
      });
      const publicMcp = createMcp(origin, uploadDir);
      async function token(scopes: string[]) {
        const response = await page.request.post("/api/builder/ai/connections", {
          headers: { Origin: origin }, data: { name: "Submission", projectId: second, days: 1, scopes },
        });
        expect(response.status()).toBe(200);
        return (await response.json()).token;
      }
      try {
        await publicMcp.connect(await token(["builds", "images", "open"]));
        const image = await publicMcp.call("upload_image", { projectId: second, kind: "ICON", filePath: "icon.png" });
        const draft = await publicMcp.call("upload_build", {
          projectId: second, filePath: "public.apk", changelog, visibility: "PUBLIC",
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
