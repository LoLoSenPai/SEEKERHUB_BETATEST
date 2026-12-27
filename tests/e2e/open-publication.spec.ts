import { randomUUID } from "node:crypto";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { apkFixture } from "../fixtures/apk";
import { reviewEnvironment, reviewPage, reviewStorage } from "../fixtures/open-beta";
import { captureWorkspace } from "../fixtures/workspace-capture";

async function removeUploads(prisma: PrismaClient, projectId: string, ownerId: string, bucket: string) {
  const sessions = await prisma.releaseUploadSession.findMany({
    where: { projectId, userId: ownerId }, select: { id: true, storageKey: true },
  });
  if (!sessions.length) return;
  // Finalization reserves both keys, even when it fails before creating a release.
  const prefix = `projects/${projectId}/`;
  const keys = sessions.flatMap(session => {
    if (!session.storageKey.startsWith(prefix + "release-upload-sessions/") || session.storageKey.includes("..")) {
      throw new Error("Unexpected staging key; refusing cleanup.");
    }
    return [session.storageKey, `${prefix}inspected-apks/${session.id}/release.apk`];
  });
  const storage = reviewStorage();
  try {
    for (const Key of keys) await storage.send(new DeleteObjectCommand({ Bucket: bucket, Key }));
  } finally { storage.destroy(); }
  await prisma.storageDeletionTask.deleteMany({ where: { storageKey: { in: keys }, resourceId: { in: sessions.map(s => s.id) } } });
}

async function checkOpenFields(page: Page) {
  const audience = page.getByLabel("Who can join?", { exact: true });
  await expect(audience.locator("option")).toHaveText(["Android", "Solana wallet", "Seeker Genesis Token"]);
  await expect(page.locator('[name="inviteScope"], [name="testerGroupId"], [name="walletAllowlist"], ' +
    '[name="allowPreviousReleases"], [name="requireSolanaMobile"], [name="requireInviteAcceptance"]')).toHaveCount(0);
  return audience;
}

test("builder publishes a one-seat unlisted Android beta and a new guest joins without an invite", async ({ browser }, testInfo) => {
  test.setTimeout(150_000);
  const { databaseUrl, baseUrl, storageOrigin, bucket } = reviewEnvironment();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  const contexts: BrowserContext[] = [];
  const guestIds = new Set<string>();
  const errors: string[] = [];
  const id = randomUUID();
  const slug = `open-e2e-${id}`;
  const email = `${slug}@example.test`;
  const password = `Review-${id}-password`;
  const name = "North Trail";
  const publisherName = "North Studio";
  const focus = "Save a trail and reopen it offline.";
  const apk = apkFixture();
  let ownerId: string | undefined;
  let projectId: string | undefined;

  const newPage = () => reviewPage(browser, contexts, errors);

  try {
    const owner = await prisma.user.create({ data: {
      name: "Open beta E2E builder", email, emailVerified: true,
      builderProfile: { create: { maxApkBytes: 10_000, maxStorageBytes: 10_000 } },
    } });
    ownerId = owner.id;
    await prisma.account.create({ data: {
      userId: owner.id, accountId: owner.id, providerId: "credential", password: await hashPassword(password),
    } });
    const project = await prisma.appProject.create({ data: { ownerId: owner.id, slug, name, publisherName } });
    projectId = project.id;
    const page = await newPage();
    const projectPath = `/builder/apps/${slug}`;
    const review = page.getByRole("region", { name: "Review before publication" });
    const reviewButton = page.getByRole("button", { name: "Review beta", exact: true });
    const capture = async (file: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await captureWorkspace(page, testInfo.outputPath(file));
    };

    await test.step("Start a real upload and inspect Public without submitting it", async () => {
      await page.goto(`${baseUrl}/sign-in?method=password&returnTo=${encodeURIComponent(projectPath)}`);
      await page.getByLabel("Email", { exact: true }).fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page).toHaveURL(baseUrl + projectPath, { timeout: 30_000 });
      await page.getByRole("link", { name: "Upload build", exact: true }).click();
      await page.getByLabel("Choose a signed Android APK").setInputFiles({
        name: "open-fixture.apk", mimeType: "application/vnd.android.package-archive", buffer: apk,
      });
      const next = page.getByRole("button", { name: "Continue", exact: true });
      await next.click();
      await page.getByLabel("What to test", { exact: true }).fill("Check offline map changes.\n- [ ] Save a trail");
      await next.click();
      await expect(page.getByRole("radio", { name: "Private", exact: true })).toBeChecked();
      await page.getByRole("radio", { name: "Public", exact: true }).check();
      const audience = await checkOpenFields(page);
      await expect(page.getByRole("region", { name: "Beta details" })).toContainText("A verified APK signer and admin review are required.");
      await expect(page.getByLabel("Public publisher name")).toHaveValue(publisherName);
      await page.getByLabel("Testing focus", { exact: true }).fill(focus);
      await audience.selectOption("seeker");
      const category = page.getByLabel("Category", { exact: true });
      await expect(category).toHaveValue("");
      await reviewButton.click();
      await expect(page.locator("form").getByRole("alert")).toContainText("Choose a category");
      await category.selectOption("TOOLS");
      await reviewButton.click();
      await expect(review).toContainText("A verified APK signer is required.");
      await expect(review).toContainText("verified Seeker Genesis Token");
      const submit = page.getByRole("button", { name: "Upload and submit for review" });
      await expect(submit).toBeDisabled();
      await review.getByRole("checkbox", { name: /I confirm anyone can discover this beta in Explore after approval/ }).check();
      await expect(submit).toBeEnabled();
      await page.getByRole("button", { name: "Back", exact: true }).click();
    });

    const deadline = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 16);
    const expiresAt = new Date(deadline + ":00Z").toISOString();
    const publish = page.getByRole("button", { name: "Upload and publish unlisted", exact: true });
    await test.step("Validate places, expiration and fresh Unlisted consent", async () => {
      await page.getByRole("radio", { name: "Unlisted", exact: true }).check();
      const audience = await checkOpenFields(page);
      await audience.selectOption("android");
      await page.getByLabel("Category", { exact: true }).selectOption("TOOLS");
      await expect(page.getByLabel("Testing focus", { exact: true })).toHaveValue(focus);
      const places = page.getByLabel("Tester places (optional)");
      const expiry = page.getByLabel("Enrollment ends (optional)");
      for (const invalid of ["0", "10001", "1.5"]) {
        await places.fill(invalid);
        await reviewButton.click();
        await expect(page.locator("form").getByRole("alert")).toContainText("Tester places must be between 1 and 10,000");
      }
      await places.fill("1");
      await expiry.fill("2001-01-01T10:00");
      await reviewButton.click();
      await expect(page.locator("form").getByRole("alert")).toContainText("Choose an expiration in the future.");
      await expiry.fill(deadline);
      const preview = page.getByRole("complementary", { name: "Tester preview" });
      await expect(preview).toContainText("Unlisted · Link only");
      await expect(preview).toContainText("No invitation needed");
      await expect(preview).toContainText(deadline.replace("T", " "));
      await capture("unlisted-wizard-mobile.png");
      await reviewButton.click();
      await expect(review).toContainText("This release only");
      await expect(review).toContainText(/1 place · Expires/);
      await expect(review).toContainText("Android · No wallet required");
      await expect(review).toContainText("the beta will not appear in Explore");
      await expect(review).toContainText(focus);
      const consent = review.getByRole("checkbox", {
        name: "I confirm anyone with the link can share it and eligible testers can join without an invitation.", exact: true,
      });
      await expect(consent).not.toBeChecked();
      await expect(publish).toBeDisabled();
      await capture("unlisted-review-mobile.png");
      await consent.check();
      await expect(publish).toBeEnabled();
      expect(await prisma.releaseUploadSession.count({ where: { projectId: project.id } })).toBe(0);
    });

    const release = await test.step("Publish through the wizard and verify the persisted listing", async () => {
      const [response] = await Promise.all([
        page.waitForResponse(r => r.request().method() === "POST" && /^\/api\/releases\/[^/]+\/publish$/.test(new URL(r.url()).pathname),
          { timeout: 60_000 }),
        publish.click(),
      ]);
      expect(response.status(), await response.text()).toBe(200);
      expect(response.request().postDataJSON()).toMatchObject({
        confirmAudienceBroadening: true,
        invitation: { scope: "release", maxUses: 1, expiresAt, beta: {
          mode: "UNLISTED", category: "TOOLS", publisherName, testingFocus: focus,
        } },
      });
      const { releaseId } = await response.json();
      expect(releaseId).toEqual(expect.any(String));
      const saved = await prisma.release.findFirstOrThrow({
        where: { id: releaseId, projectId: project.id },
        include: { betaListing: true, accessPolicy: { include: { walletEntries: true } }, buildAsset: true },
      });
      expect(saved).toMatchObject({
        status: "PUBLISHED", versionName: "1.2.3", versionCode: 42, invitationDraft: null,
        buildAsset: { fileSizeBytes: BigInt(apk.length), validatedAt: expect.any(Date) },
        betaListing: { name, mode: "UNLISTED", publisherName, category: "TOOLS", testingFocus: focus,
          review: "APPROVED", maxSeats: 1, closesAt: new Date(expiresAt), closedAt: null },
        accessPolicy: { requireInviteAcceptance: false, requireLinkedWallet: false, requireSolanaMobile: false,
          requireVerifiedSeeker: false, testerGroupId: null, allowPreviousReleases: false, walletEntries: [] },
      });
      expect(await prisma.inviteLink.count({ where: { projectId: project.id } })).toBe(0);
      await expect(page).toHaveURL(url => url.pathname === `${projectPath}/releases/${saved.id}` && !url.searchParams.has("invite"));
      await expect(page.getByText("Link only, not in Explore", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Copy invite link" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Copy beta link" })).toBeVisible();
      const qr = page.getByRole("button", { name: "QR code", exact: true });
      await qr.click();
      const dialog = page.getByRole("dialog", { name: "Scan to open on Android" });
      await expect(dialog.getByRole("img", { name: "QR code for unlisted access" })).toBeVisible();
      const png = dialog.getByRole("link", { name: "Download QR code (PNG)" });
      await expect(png).toHaveAttribute("href", /^data:image\/png;base64,iVBORw0KGgo/);
      const download = page.waitForEvent("download");
      await png.click();
      expect((await download).suggestedFilename()).toBe("seekerhub-unlisted-qr.png");
      await page.keyboard.press("Escape");
      await expect(dialog).not.toBeVisible();
      await expect(qr).toBeFocused();
      return saved;
    });

    if (!release.betaListing) throw new Error("Missing beta listing after publication.");
    const listingId = release.betaListing.id;
    const share = page.locator('a[href*="/beta/"]', { hasText: "/beta/" });
    const betaUrl = await share.getAttribute("href");
    if (!betaUrl) throw new Error("Missing share URL on the owner page.");
    expect(betaUrl).toBe(`${baseUrl}/beta/${listingId}`);
    expect(new URL(betaUrl).pathname).toMatch(/^\/beta\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
    const guest = await newPage();
    const other = await newPage();
    const access = guest.getByRole("region", { name: "Beta access" });
    const join = access.getByRole("button", { name: "Join beta", exact: true });
    await test.step("Close and reopen the same link as owner", async () => {
      const close = page.getByRole("button", { name: "Close enrollment", exact: true });
      const reopen = page.getByRole("button", { name: "Reopen enrollment", exact: true });
      await close.click();
      await expect(reopen).toBeVisible();
      await expect(share).toHaveCount(0);
      await guest.goto(betaUrl);
      await expect(access.getByRole("status")).toContainText("Registration has closed.");
      await expect(join).toHaveCount(0);
      await reopen.click();
      await expect(close).toBeVisible();
      await expect(share).toHaveAttribute("href", betaUrl);
      await guest.reload();
      await expect(join).toBeVisible();
      await expect(access).toContainText("1 spot left");
      await expect(access).toContainText("Join as a guest in this browser.");
      await expect(guest.getByRole("heading", { name, exact: true })).toBeVisible();
      await expect(guest.getByText(focus, { exact: true })).toBeVisible();
      // Keep another browser on the open page to exercise the server-side race for the last seat.
      await other.goto(betaUrl);
      await expect(other.getByRole("button", { name: "Join beta", exact: true })).toBeVisible();
    });

    async function joinAsGuest(visitor: Page) {
      const [userId, result] = await Promise.all([
        visitor.waitForResponse(r => r.url() === baseUrl + "/api/auth/sign-in/anonymous" && r.request().method() === "POST")
          .then(async response => {
            expect(response.ok()).toBe(true);
            const { user } = await response.json();
            if (typeof user?.id !== "string" || !user.id) throw new Error("Missing guest ID.");
            guestIds.add(user.id);
            return user.id as string;
          }),
        visitor.waitForResponse(r => r.url() === `${baseUrl}/api/betas/${listingId}/join` && r.request().method() === "POST"),
        visitor.getByRole("button", { name: "Join beta", exact: true }).click(),
      ]);
      return { userId, result };
    }

    const releasePath = `/tester/releases/${release.id}`;
    const downloadPath = `/api/downloads/${release.id}`;
    await test.step("Join directly as a fresh guest without a wallet", async () => {
      const { userId, result: response } = await joinAsGuest(guest);
      expect(response.status(), await response.text()).toBe(200);
      expect(await response.json()).toMatchObject({ joined: true, redirectTo: releasePath });
      await expect(guest).toHaveURL(baseUrl + releasePath, { timeout: 30_000 });
      await expect(guest.getByRole("link", { name: "Download APK" })).toHaveAttribute("href", downloadPath);
      const enrollment = await prisma.betaEnrollment.findFirstOrThrow({
        where: { releaseId: release.id }, select: { source: true, user: { select: { id: true, isAnonymous: true, wallets: true } } },
      });
      expect(enrollment).toEqual({ source: "OPEN", user: { id: userId, isAnonymous: true, wallets: [] } });
    });

    await test.step("Reject a second guest on the stale page and deny direct APK access", async () => {
      const { result: denied } = await joinAsGuest(other);
      expect(guestIds.size).toBe(2);
      expect(denied.status()).toBe(409);
      expect(await denied.json()).toMatchObject({ code: "BETA_FULL" });
      const secondAccess = other.getByRole("region", { name: "Beta access" });
      await expect(secondAccess.getByRole("status")).toContainText("All spots are taken.");
      await expect(secondAccess.getByRole("button", { name: "Join beta" })).toHaveCount(0);
      const blocked = await other.request.get(baseUrl + downloadPath, { maxRedirects: 0 });
      expect(blocked.status()).toBe(403);
      expect(await prisma.betaEnrollment.count({ where: { releaseId: release.id } })).toBe(1);
      await page.reload();
      await expect(page.getByText("1 / 1 place filled", { exact: true })).toBeVisible();
    });

    await test.step("Download the exact APK via the tester link and return through My betas", async () => {
      const href = await guest.getByRole("link", { name: "Download APK" }).getAttribute("href");
      expect(href).toBe(downloadPath);
      // Check the redirect before following it: APIRequestContext does not use browser route guards.
      const redirect = await guest.request.get(baseUrl + href, { maxRedirects: 0 });
      expect([302, 307]).toContain(redirect.status());
      const location = new URL(redirect.headers().location);
      expect(location.origin).toBe(storageOrigin);
      const download = await guest.request.get(location.href, { maxRedirects: 0 });
      expect(download.status()).toBe(200);
      expect(await download.body()).toEqual(apk);
      await guest.getByRole("main").getByRole("link", { name: "Back to My betas", exact: true }).click();
      await expect(guest).toHaveURL(baseUrl + "/tester");
      await expect(guest.getByRole("heading", { name: "My betas", exact: true })).toBeVisible();
      const card = guest.getByRole("article").filter({ has: guest.getByRole("heading", { name, exact: true }) });
      const openBuild = card.getByRole("link", { name: /Resume testing|Open beta/ });
      await expect(openBuild).toHaveAttribute("href", releasePath);
      await openBuild.click();
      await expect(guest).toHaveURL(baseUrl + releasePath);
      await expect(guest.getByRole("link", { name: "Download APK" })).toBeVisible();
      expect(await prisma.inviteLink.count({ where: { projectId: project.id } })).toBe(0);
    });
  } finally {
    try {
      const closed = await Promise.allSettled(contexts.map(context => context.close()));
      expect.soft(closed.filter(result => result.status === "rejected"), "Browser context cleanup").toEqual([]);
      expect.soft(errors, "Unexpected browser errors").toEqual([]);
      if (guestIds.size) await prisma.user.deleteMany({ where: { id: { in: [...guestIds] }, isAnonymous: true } });
      if (projectId && ownerId) {
        await removeUploads(prisma, projectId, ownerId, bucket);
        await prisma.appProject.deleteMany({ where: { id: projectId, ownerId, slug } });
      }
      if (ownerId) await prisma.user.deleteMany({ where: { id: ownerId, email } });
    } finally {
      await prisma.$disconnect();
    }
  }
});
