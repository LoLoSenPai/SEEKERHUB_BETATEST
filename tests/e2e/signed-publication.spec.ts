import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { DeleteObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { expect, test, type BrowserContext } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { hasAndroidSigner, withAndroidSigner } from "../fixtures/android-signer";
import { reviewEnvironment, reviewPage, reviewStorage } from "../fixtures/open-beta";

test.skip(!hasAndroidSigner, "Requires a local Android SDK (aapt2, apksigner, android.jar) and JDK (java, keytool).");

async function removeUploads(db: PrismaClient, projectId: string, ownerId: string, bucket: string) {
  const sessions = await db.releaseUploadSession.findMany({
    where: { projectId, userId: ownerId }, select: { id: true, storageKey: true },
  });
  if (!sessions.length) return;
  // Both objects can exist even if finalization never committed a BuildAsset.
  const prefix = `projects/${projectId}/release-upload-sessions/`;
  const keys = sessions.flatMap(({ id, storageKey }) => {
    if (![projectId, id].every(value => /^[a-z0-9_-]+$/i.test(value)) ||
        !storageKey.startsWith(prefix) || !/^[\w-]+\/v2-v3\.apk$/.test(storageKey.slice(prefix.length))) {
      throw new Error("Unexpected signed fixture upload; refusing cleanup.");
    }
    return [storageKey, `projects/${projectId}/inspected-apks/${id}/release.apk`];
  });
  const storage = reviewStorage();
  try {
    for (const Key of keys) await storage.send(new DeleteObjectCommand({ Bucket: bucket, Key }));
  } finally { storage.destroy(); }
  await db.storageDeletionTask.deleteMany({
    where: { storageKey: { in: keys }, resourceId: { in: sessions.map(s => s.id) } },
  });
}

test("a saved RSA-3072 draft can be verified without reuploading or submitting it", async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const { databaseUrl, baseUrl, bucket, storageOrigin } = reviewEnvironment();
  const { body, signer } = await withAndroidSigner(async sign => {
    const signed = sign(true);
    return { body: await readFile(signed.path), signer: signed.signerSha256 };
  }, 3072);
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  const contexts: BrowserContext[] = [];
  const errors: string[] = [];
  const storage = reviewStorage();
  const slug = "recheck-" + randomUUID();
  const email = slug + "@example.test";
  const password = "Review-" + randomUUID();
  const key = slug + "/release.apk";
  let ownerId: string | undefined;
  try {
    const owner = await db.user.create({ data: {
      name: "Draft builder", email, emailVerified: true, builderProfile: { create: {} },
    } });
    ownerId = owner.id;
    await db.account.create({ data: {
      userId: owner.id, accountId: owner.id, providerId: "credential", password: await hashPassword(password),
    } });
    const invitationDraft = { scope: "release", testerGroupId: null, maxUses: null, expiresAt: null, beta: {
      mode: "PUBLIC", category: "GAMES", publisherName: "Game studio", testingFocus: "Check the menus.",
    } };
    const draft = await db.release.create({ data: {
      status: "DRAFT", versionCode: 1, versionName: "1", changelog: "Check menus", invitationDraft,
      createdBy: { connect: { id: owner.id } },
      project: { create: { slug, name: "Test game", ownerId: owner.id, androidPackageName: "invalid.example.signerfixture" } },
      accessPolicy: { create: { requireInviteAcceptance: false } },
      buildAsset: { create: {
        storageKey: key, bucket, originalFileName: "game.apk", fileSizeBytes: body.length, validatedAt: new Date(),
        contentType: "application/vnd.android.package-archive", hasApkSignature: true,
        sha256Checksum: createHash("sha256").update(body).digest("hex"),
      } },
    } });
    await storage.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body }));
    const page = await reviewPage(browser, contexts, errors);
    const path = `/builder/apps/${slug}/releases/${draft.id}`;
    const verify = `${baseUrl}/api/releases/${draft.id}/verify`;
    expect((await page.request.post(verify)).status()).toBe(401);
    await page.goto(`${baseUrl}/sign-in?method=password&returnTo=${encodeURIComponent(path)}`);
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(baseUrl + path);
    const writes: string[] = [];
    page.on("request", r => {
      const url = new URL(r.url());
      if (url.origin === storageOrigin || (r.method() === "POST" && /^\/api\/(releases|uploads)\//.test(url.pathname))) writes.push(url.pathname);
    });
    const response = page.waitForResponse(verify);
    await page.getByRole("button", { name: "Verify saved APK" }).click();
    expect(await (await response).json()).toEqual({ androidDebugCertificate: false });
    await expect(page.getByText("APK signature verified", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("APK signature verified", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("verified-draft.png"), fullPage: true });
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByLabel("Category", { exact: true })).toHaveValue("GAMES");
    await page.getByRole("button", { name: "Review beta", exact: true }).click();
    await expect(page.getByRole("button", { name: "Submit for admin review" })).toBeDisabled();
    expect(writes).toEqual([new URL(verify).pathname]);
    expect(await db.release.findUniqueOrThrow({ where: { id: draft.id }, include: { buildAsset: true, betaListing: true } }))
      .toMatchObject({ status: "DRAFT", invitationDraft, betaListing: null, buildAsset: { signerSha256: signer, androidDebugCertificate: false } });
    expect(errors).toEqual([]);
  } finally {
    await Promise.allSettled(contexts.map(c => c.close()));
    try {
      await storage.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      if (ownerId) {
        await db.auditLog.deleteMany({ where: { actorUserId: ownerId } });
        await db.user.deleteMany({ where: { id: ownerId, email } });
      }
    } finally { storage.destroy(); await db.$disconnect(); }
  }
});

test("a signed public upload shows the verified certificate to its owner but stays closed pending review", async ({
  browser, browserName,
}) => {
  test.skip(browserName !== "chromium", "This upload scenario targets Chromium.");
  test.setTimeout(180_000);
  const { databaseUrl, baseUrl, bucket, storageOrigin } = reviewEnvironment();
  const buildId = (await readFile(".next/BUILD_ID", "utf8")).trim();
  expect(buildId).toMatch(/^[\w-]+$/);
  expect(buildId).not.toBe("development");

  const { apk, signerSha256 } = await withAndroidSigner(async sign => {
    const signed = sign(true);
    return { apk: { name: signed.name, mimeType: "application/vnd.android.package-archive", buffer: await readFile(signed.path) },
      signerSha256: signed.signerSha256 };
  });
  const sha256Checksum = createHash("sha256").update(apk.buffer).digest("hex");
  const packageName = "invalid.example.signerfixture";
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  const contexts: BrowserContext[] = [];
  const errors: string[] = [];
  const slug = `signed-e2e-${randomUUID()}`;
  const email = `${slug}@example.test`;
  const password = `Review-${randomUUID()}`;
  const name = "Signed Trail";
  const publisherName = "Trail Studio";
  const testingFocus = "Save a trail and reopen it offline.";
  const projectPath = `/builder/apps/${slug}`;
  let ownerId: string | undefined;
  let projectId: string | undefined;
  let guestId: string | undefined;

  try {
    const page = await reviewPage(browser, contexts, errors);
    const signIn = await page.goto(`${baseUrl}/sign-in?method=password&returnTo=${encodeURIComponent(projectPath)}`);
    expect(signIn?.status()).toBe(200);
    // A previous build on disk alone does not prove that the local server is running it.
    expect(await signIn?.text(), "Run the matching local Next production build, not next dev").toContain(buildId);

    const owner = await db.user.create({ data: {
      name: "Signed beta E2E builder", email, emailVerified: true,
      builderProfile: { create: { maxApkBytes: apk.buffer.length, maxStorageBytes: 2 * apk.buffer.length } },
    } });
    ownerId = owner.id;
    await db.account.create({ data: {
      userId: owner.id, accountId: owner.id, providerId: "credential", password: await hashPassword(password),
    } });
    const project = await db.appProject.create({ data: { ownerId: owner.id, slug, name, publisherName } });
    projectId = project.id;

    await test.step("Choose the signed APK and confirm Public for Android in the wizard", async () => {
      await page.getByLabel("Email", { exact: true }).fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page).toHaveURL(baseUrl + projectPath, { timeout: 30_000 });
      await page.getByRole("link", { name: "Upload build", exact: true }).click();
      await page.getByLabel("Choose a signed Android APK").setInputFiles(apk);
      const next = page.getByRole("button", { name: "Continue", exact: true });
      await next.click();
      await page.getByLabel("What to test", { exact: true }).fill("Check offline trail changes.");
      await next.click();
      await page.getByRole("radio", { name: "Public", exact: true }).check();
      await page.getByLabel("Who can join?", { exact: true }).selectOption("android");
      await page.getByLabel("Category", { exact: true }).selectOption("TOOLS");
      await page.getByLabel("Testing focus", { exact: true }).fill(testingFocus);
      await page.getByRole("button", { name: "Review beta", exact: true }).click();
      const review = page.getByRole("region", { name: "Review before publication" });
      await review.getByRole("checkbox", { name: /I confirm anyone can discover this beta in Explore after approval/ }).check();
    });

    const release = await test.step("Match the uploaded bytes and Android certificate through finalization and publication", async () => {
      const waitForPost = (path: RegExp) => page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.origin === baseUrl && response.request().method() === "POST" && path.test(url.pathname);
      }, { timeout: 60_000 });
      const [put, releaseId, publish] = await Promise.all([
        page.waitForResponse(r => r.request().method() === "PUT" && new URL(r.url()).origin === storageOrigin,
          { timeout: 60_000 }),
        waitForPost(/^\/api\/uploads\/releases\/[^/]+\/finalize$/).then(async response => {
          expect(response.status(), await response.text()).toBe(200);
          const result = await response.json();
          expect(result).toMatchObject({
            releaseId: expect.any(String),
            metadata: { packageName, signatureMarkerDetected: true, signerSha256, sha256Checksum, androidDebugCertificate: false },
          });
          return result.releaseId as string;
        }),
        waitForPost(/^\/api\/releases\/[^/]+\/publish$/),
        page.getByRole("button", { name: "Upload and submit for review", exact: true }).click(),
      ]);
      expect(put.ok()).toBe(true);
      expect(publish.url()).toBe(`${baseUrl}/api/releases/${releaseId}/publish`);
      expect(publish.status(), await publish.text()).toBe(200);
      expect(await publish.json()).toMatchObject({ releaseId });
      expect(publish.request().postDataJSON()).toMatchObject({
        confirmAudienceBroadening: true, invitation: { scope: "release", beta: { mode: "PUBLIC", testingFocus } },
      });
      const saved = await db.release.findFirstOrThrow({
        where: { id: releaseId, projectId: project.id, createdById: owner.id },
        include: { project: true, buildAsset: true, betaListing: true, accessPolicy: true },
      });
      expect(saved).toMatchObject({
        status: "PUBLISHED", versionName: "1", versionCode: 1, invitationDraft: null,
        project: { androidPackageName: packageName, approvedSignerSha256: null },
        buildAsset: { hasApkSignature: true, signerSha256, sha256Checksum, validatedAt: expect.any(Date), androidDebugCertificate: false,
          fileSizeBytes: BigInt(apk.buffer.length) },
        betaListing: { name, publisherName, category: "TOOLS", testingFocus, mode: "PUBLIC", review: "PENDING",
          reviewedAt: null, closedAt: null },
        accessPolicy: { requireInviteAcceptance: false, requireLinkedWallet: false, requireVerifiedSeeker: false },
      });
      expect(await db.inviteLink.count({ where: { projectId: project.id } })).toBe(0);
      return saved;
    });

    await test.step("Show the owner the pending listing and verified signer without a share link", async () => {
      await expect(page).toHaveURL(url => url.origin === baseUrl &&
        url.pathname === `${projectPath}/releases/${release.id}` && !url.searchParams.has("invite"));
      await expect(page.getByText("Pending admin review", { exact: true })).toBeVisible();
      await page.getByText("Technical details", { exact: true }).click();
      await expect(page.getByText(`Verified: ${signerSha256}`, { exact: true })).toBeVisible();
      await expect(page.getByText(testingFocus, { exact: true })).toBeVisible();
      await expect(page.locator('a[href*="/beta/"]')).toHaveCount(0);
      await expect(page.getByRole("button", { name: /Copy (beta|invite) link/ })).toHaveCount(0);
    });

    await test.step("Deny a separate tester even with the listing and release IDs", async () => {
      if (!release.betaListing) throw new Error("Missing public listing.");
      const listingId = release.betaListing.id;
      const guest = await reviewPage(browser, contexts, errors);
      await guest.goto(`${baseUrl}/beta/${listingId}`);
      // Next can stream the not-found UI with an HTTP 200.
      await expect(guest.getByRole("heading", { name: "This beta is unavailable.", exact: true })).toBeVisible();
      await expect(guest.locator("body")).not.toContainText(name);
      await expect(guest.getByRole("button", { name: "Join beta" })).toHaveCount(0);
      const session = await guest.request.post(baseUrl + "/api/auth/sign-in/anonymous", {
        headers: { origin: baseUrl }, data: {}, maxRedirects: 0,
      });
      expect(session.ok()).toBe(true);
      const { user } = await session.json();
      if (typeof user?.id !== "string" || !user.id) throw new Error("Missing guest ID.");
      guestId = user.id;
      const denied = await guest.request.post(`${baseUrl}/api/betas/${listingId}/join`, { data: {}, maxRedirects: 0 });
      expect(denied.status()).toBe(404);
      expect(await denied.json()).toMatchObject({ code: "NOT_FOUND" });
      const download = await guest.request.get(`${baseUrl}/api/downloads/${release.id}`, { maxRedirects: 0 });
      expect(download.status()).toBe(403);
      expect(await db.betaEnrollment.count({ where: { releaseId: release.id } })).toBe(0);
    });

    await test.step("Edit the first pending submission without opening enrollment", async () => {
      if (!release.betaListing) throw new Error("Missing public listing.");
      const { id, updatedAt } = release.betaListing;
      await expect(page.getByRole("link", { name: "Edit app name, description and images" }))
        .toHaveAttribute("href", projectPath + "/profile?releaseId=" + release.id);
      await page.getByRole("button", { name: "Edit public listing" }).click();
      await expect(page.getByLabel("Category", { exact: true })).toHaveValue("TOOLS");
      const focus = "Save two trails and try opening them offline.";
      await page.getByLabel("Testing focus", { exact: true }).fill(focus);
      const submit = page.getByRole("button", { name: "Resubmit for review" });
      await expect(submit).toBeDisabled();
      await page.getByRole("checkbox", { name: /I agree to resubmit/ }).check();
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url() === `${baseUrl}/api/betas/${id}/manage` && r.request().method() === "POST"),
        submit.click(),
      ]);
      expect(response.status(), await response.text()).toBe(200);
      expect(response.request().postDataJSON()).toEqual({
        action: "resubmit", updatedAt: updatedAt.toISOString(), consent: true,
        details: { publisherName, category: "TOOLS", testingFocus: focus },
      });
      await expect(page.getByRole("button", { name: "Edit public listing" })).toBeVisible();
      await expect(page.getByText(focus, { exact: true })).toBeVisible();
      await expect(page.getByText("Pending admin review", { exact: true })).toBeVisible();
      await expect(page.locator('a[href*="/beta/"]')).toHaveCount(0);
    });

    await test.step("Correct a rejected listing without replacing the APK or bypassing review", async () => {
      if (!release.betaListing) throw new Error("Missing public listing.");
      const where = { id: release.betaListing.id };
      await db.betaListing.update({ where, data: {
        review: "REJECTED", reviewNote: "Please describe the offline test in more detail.", reviewedAt: new Date(),
      } });
      await page.reload();
      await expect(page.getByText("Please describe the offline test in more detail.")).toBeVisible();
      const agree = page.getByRole("checkbox", { name: /I agree to resubmit/ });
      const send = page.getByRole("button", { name: "Resubmit for review" });
      await expect(send).toBeDisabled();
      await agree.check();
      await page.getByLabel("Public publisher name").fill("North Trail Studio");
      await expect(agree).not.toBeChecked();
      await page.getByLabel("Category", { exact: true }).selectOption("SOCIAL");
      const focus = "Turn off Wi-Fi and open a saved trail. Can you see all the stops?";
      await page.getByLabel("Testing focus", { exact: true }).fill(focus);
      await expect(send).toBeDisabled();
      await agree.check();
      await send.click();
      await expect(page.getByText("Pending admin review", { exact: true })).toBeVisible();
      await expect(page.getByText(focus, { exact: true })).toBeVisible();
      await expect(page.locator('a[href*="/beta/"]')).toHaveCount(0);
      expect(await db.betaListing.findUniqueOrThrow({ where })).toMatchObject({
        review: "PENDING", mode: "PUBLIC", testingFocus: focus, publisherName: "North Trail Studio", category: "SOCIAL",
        reviewNote: null, releaseId: release.id,
      });
    });

    await test.step("Withdraw the listing and recover the legacy APK signer when reopening Public on mobile", async () => {
      if (!release.betaListing || !release.buildAsset) throw new Error("Missing signed release fixture.");
      const listing = { id: release.betaListing.id, releaseId: release.id };
      const asset = release.buildAsset;
      const uploads: string[] = [];
      page.on("request", request => {
        const { origin, pathname } = new URL(request.url());
        if ((origin === storageOrigin && request.method() === "PUT") ||
            (origin === baseUrl && pathname.startsWith("/api/uploads/releases") && request.method() === "POST")) {
          uploads.push(pathname);
        }
      });
      expect(page.viewportSize()?.width).toBe(390);
      const changeVisibility = async (mode: "PRIVATE" | "PUBLIC", simulateDebug = false) => {
        await page.getByRole("button", { name: "Change visibility", exact: true }).click();
        const form = page.getByRole("form", { name: "Change visibility" });
        await form.getByRole("radio", { name: mode === "PRIVATE" ? "Private" : "Public", exact: true }).check();
        if (mode === "PUBLIC") {
          await form.getByLabel("Public publisher name").fill(publisherName);
          await form.getByLabel("Category", { exact: true }).selectOption("TOOLS");
          await form.getByLabel("Testing focus", { exact: true }).fill(testingFocus);
        }
        await form.getByRole("checkbox", { name: "I confirm this change" }).check();
        const [response] = await Promise.all([
          page.waitForResponse(r => r.url() === `${baseUrl}/api/releases/${release.id}/visibility` &&
            r.request().method() === "POST", { timeout: 60_000 }),
          form.getByRole("button", { name: mode === "PRIVATE" ? "Make private" : "Submit for review", exact: true }).click(),
        ]);
        if (simulateDebug) {
          expect(response.status()).toBe(409);
          await expect(form.getByRole("alert")).toContainText("Android Debug");
          await expect(form.getByRole("radio", { name: "Public", exact: true })).toBeDisabled();
          await expect(form.getByRole("radio", { name: "Private", exact: true })).toBeChecked();
          await expect(form.getByRole("link", { name: "Upload a release-signed build" })).toHaveAttribute("href", projectPath + "/releases/new");
          await form.getByRole("radio", { name: "Unlisted" }).check();
          await expect(form.getByRole("checkbox", { name: "I confirm this change" })).not.toBeChecked();
          await form.getByRole("button", { name: "Cancel" }).click();
          return;
        }
        expect(response.status(), await response.text()).toBe(200);
        expect(response.request().postDataJSON()).toMatchObject({ mode, consent: true });
        expect(await response.json()).toMatchObject({ mode });
      };

      await changeVisibility("PRIVATE");
      await expect(page.getByText("Pending admin review", { exact: true })).toHaveCount(0);
      expect(await db.betaListing.findUniqueOrThrow({ where: listing })).toMatchObject({
        withdrawnAt: expect.any(Date),
      });

      // Simulate an APK stored before certificate fingerprints were persisted.
      await db.buildAsset.update({
        where: { id: asset.id, releaseId: release.id, signerSha256 }, data: { signerSha256: null, androidDebugCertificate: null },
      });
      await page.reload();
      await page.route(baseUrl + "/api/releases/" + release.id + "/visibility", route =>
        route.fulfill({ status: 409, json: { code: "APK_DEBUG_CERTIFICATE" } }), { times: 1 });
      await changeVisibility("PUBLIC", true);
      await page.reload();
      await changeVisibility("PUBLIC");
      await expect(page.getByText("Pending admin review", { exact: true })).toBeVisible();
      await page.getByText("Technical details", { exact: true }).click();
      await expect(page.getByText(`Verified: ${signerSha256}`, { exact: true })).toBeVisible();
      await expect(page.locator('a[href*="/beta/"]')).toHaveCount(0);
      await expect(page.getByRole("button", { name: /Copy (beta|invite|release) link/ })).toHaveCount(0);

      expect(await db.release.findMany({
        where: { projectId: project.id }, include: { buildAsset: true, betaListing: true },
      })).toMatchObject([{
        id: release.id, status: "PUBLISHED", versionName: release.versionName, versionCode: release.versionCode,
        buildAsset: { id: asset.id, bucket: asset.bucket, storageKey: asset.storageKey, uploadedAt: asset.uploadedAt,
          sha256Checksum, signerSha256, androidDebugCertificate: false },
        betaListing: { releaseId: release.id, mode: "PUBLIC", withdrawnAt: null, review: "PENDING", reviewedAt: null,
          publisherName, testingFocus, category: "TOOLS" },
      }]);
      expect(await db.betaListing.findUnique({ where: listing })).toBeNull();
      expect(await db.releaseUploadSession.count({ where: { projectId: project.id } })).toBe(1);
      expect(uploads).toEqual([]);
    });

    await test.step("Keep the approved listing online and resume its proposed update", async () => {
      const approved = await db.betaListing.update({
        where: { releaseId: release.id }, data: { review: "APPROVED", reviewedAt: new Date() },
      });
      await db.appProject.update({
        where: { id: project.id }, data: { approvedSignerSha256: signerSha256, description: "New trail guide" },
      });
      await page.reload();
      const link = page.locator(`a[href$="/beta/${approved.id}"]`);
      await expect(link).toBeVisible();
      await expect(page.getByText(/approved listing stays online/)).toBeVisible();
      await expect(page.getByText(/Profile changes since your last submission/)).toBeVisible();
      const edit = page.getByRole("button", { name: "Edit public listing" });
      await edit.click();
      const editor = page.getByRole("group", { name: "Edit public listing" });
      await expect(editor.getByText("New trail guide", { exact: true })).toBeVisible();
      const details = { publisherName: "Trail Maps", category: "GAMES", testingFocus: "Find the hidden checkpoint." };
      await page.getByLabel("Public publisher name").fill(details.publisherName);
      await page.getByLabel("Category", { exact: true }).selectOption(details.category);
      await page.getByLabel("Testing focus", { exact: true }).fill(details.testingFocus);
      const send = page.getByRole("button", { name: "Submit changes for review" });
      await expect(send).toBeDisabled();
      await page.getByRole("checkbox", { name: /I agree to resubmit/ }).check();
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url() === `${baseUrl}/api/betas/${approved.id}/manage` && r.request().method() === "POST"),
        send.click(),
      ]);
      expect(response.status(), await response.text()).toBe(200);
      expect(response.request().postDataJSON()).toEqual({
        action: "resubmit", updatedAt: approved.updatedAt.toISOString(), consent: true, details,
      });
      await expect(page.getByText("Update pending review", { exact: true })).toBeVisible();
      await expect(link).toBeVisible();
      await expect(page.getByRole("button", { name: "Close enrollment" })).toBeVisible();
      await expect(page.getByText(/Profile changes since your last submission/)).toHaveCount(0);
      await edit.click();
      await expect(page.getByLabel("Public publisher name")).toHaveValue(details.publisherName);
      await expect(page.getByLabel("Category", { exact: true })).toHaveValue(details.category);
      await expect(page.getByLabel("Testing focus", { exact: true })).toHaveValue(details.testingFocus);
      await expect(send).toBeDisabled();
      expect(await db.release.findUniqueOrThrow({ where: { id: release.id }, include: { buildAsset: true, betaListing: true } }))
        .toMatchObject({
          status: "PUBLISHED", buildAsset: { id: release.buildAsset?.id, sha256Checksum },
          betaListing: { id: approved.id, review: "APPROVED", publisherName, category: "TOOLS", testingFocus,
            description: approved.description, closedAt: null },
        });
      expect(await db.releaseUploadSession.count({ where: { projectId: project.id } })).toBe(1);
    });
  } finally {
    try {
      const closed = await Promise.allSettled(contexts.map(context => context.close()));
      expect.soft(closed.filter(result => result.status === "rejected"), "Browser context cleanup").toEqual([]);
      expect.soft(errors, "Unexpected browser errors").toEqual([]);
      if (guestId) await db.user.deleteMany({ where: { id: guestId, isAnonymous: true } });
      if (projectId && ownerId) {
        await removeUploads(db, projectId, ownerId, bucket);
        await db.appProject.deleteMany({ where: { id: projectId, ownerId, slug } });
      }
      if (ownerId) {
        await db.auditLog.deleteMany({ where: { actorUserId: ownerId } });
        await db.user.deleteMany({ where: { id: ownerId, email } });
      }
    } finally { await db.$disconnect(); }
  }
});
