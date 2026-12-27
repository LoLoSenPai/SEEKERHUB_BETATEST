import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { joinBeta } from "@/src/features/betas/enrollment";
import { changeVisibility, visibilityInput } from "@/src/features/betas/visibility";
import { visibilityRevision } from "@/src/features/betas/policy";
import { getReleaseTesterCount } from "@/src/features/projects/builder-stats";
import { claimInvite } from "@/src/lib/invite-access";
import { hashInviteToken } from "@/src/lib/invite";
import { resolveWalletSgtContext } from "@/src/lib/solana/wallet-sgt-context";
import { manageBeta, manageInput } from "@/src/features/betas/publication";
import { getBetaDetail, getExplore } from "@/src/features/betas/queries";
import { getReviewPage } from "@/src/features/betas/admin-queries";
import { exploreFilters } from "@/src/features/betas/catalog";
import { reviewBeta, reviewInput, restoreAfterPurge } from "@/src/features/betas/moderation";
import { getAccessibleReleasesForUser, getReleaseForOwner, getTesterRelease } from "@/src/features/projects/queries";
import { publishRelease } from "@/src/features/releases/publish";
import { verifyDraftApk } from "@/src/features/releases/verify-draft";
import * as storedApk from "@/src/features/betas/stored-apk";
import { publishReleaseInputSchema } from "@/src/features/releases/publish-input";
import { prisma } from "@/src/lib/db";

const integration = process.env.RUN_INTEGRATION_TESTS === "true" ? describe : describe.skip;
const run = randomUUID();
const signer = "a".repeat(64);

integration("open beta lifecycle", () => {
  const people: string[] = [];
  const packages = new Set<string>();
  let owner: string, projectId: string, admin: string;
  let version = 0;
  async function person() {
    const user = await prisma.user.create({ data: { email: randomUUID() + "@example.test", name: "Open beta test", emailVerified: true } });
    people.push(user.id);
    return user.id;
  }
  async function project(packageName = "test.seekerhub.app" + randomUUID().replaceAll("-", "")) {
    packages.add(packageName);
    return (await prisma.appProject.create({ data: {
      ownerId: owner, androidPackageName: packageName,
      name: "Beta " + run, slug: "test-" + randomUUID(), description: "Test with us",
    } })).id;
  }
  const input = (mode: "PUBLIC" | "UNLISTED" = "UNLISTED", maxUses: number | null = null, seeker = false) => publishReleaseInputSchema.parse({
    changelog: "A new build", confirmAudienceBroadening: true,
    accessPolicy: { requireInviteAcceptance: false, requireVerifiedSeeker: seeker },
    invitation: { scope: "release", maxUses, beta: {
      mode, category: "GAMES", publisherName: "Studio", testingFocus: "Try saving a level",
    } },
  });
  async function draft(id = projectId, signerSha256: string | null = signer) {
    version++;
    return prisma.release.create({ data: {
      projectId: id, createdById: owner, versionCode: version, versionName: "beta." + version, changelog: "Test", status: "DRAFT",
      buildAsset: { create: {
        storageKey: run + "/" + version, bucket: "test", originalFileName: "beta.apk", fileSizeBytes: 1200, contentType: "application/vnd.android.package-archive",
        validatedAt: new Date(), sha256Checksum: "f".repeat(64), hasApkSignature: true, signerSha256,
        androidDebugCertificate: signerSha256 ? false : null,
      } },
    } });
  }
  async function publish(data = input(), id = projectId) {
    const { id: releaseId } = await draft(id);
    const result = await publishRelease(owner, releaseId, data);
    expect(result.inviteId).toBeNull();
    return prisma.betaListing.findUniqueOrThrow({ where: { releaseId } });
  }
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    if (!["localhost", "127.0.0.1"].includes(url.hostname) || !url.pathname.includes("test")) throw new Error("Use a local test DB.");
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "true");
    owner = await person();
    admin = await person();
    await prisma.builderProfile.create({ data: { userId: admin, isAdmin: true } });
    await prisma.builderProfile.create({ data: { userId: owner } });
    projectId = await project();
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (!people.length) return;
    await prisma.betaPackage.deleteMany({ where: { packageName: { in: [...packages] } } });
    await prisma.auditLog.deleteMany({ where: { actorUserId: { in: people } } });
    await prisma.user.deleteMany({ where: { id: { in: people } } });
  });

  it("fails closed when switched off and rolls back an unconfirmed or unsigned public submission", async () => {
    const build = await draft(projectId, null);
    await expect(publishRelease(owner, build.id, { ...input(), confirmAudienceBroadening: false })).rejects.toMatchObject({ code: "AUDIENCE_CONFIRMATION_REQUIRED" });
    await expect(publishRelease(owner, build.id, input("PUBLIC"))).rejects.toMatchObject({ code: "SIGNER_REQUIRED" });
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "false");
    try {
      await expect(publishRelease(owner, build.id, input())).rejects.toMatchObject({ code: "BETAS_DISABLED" });
    } finally { vi.stubEnv("PUBLIC_BETAS_ENABLED", "true"); }
    expect(await prisma.release.findUnique({ where: { id: build.id }, include: { betaListing: true } })).toMatchObject({ status: "DRAFT", betaListing: null });
  });

  it("restricts verification to owned drafts and refuses stale results", async () => {
    const build = await draft(projectId, null);
    const inspect = vi.spyOn(storedApk, "verifyStoredApk").mockImplementation(async () => {
      await prisma.buildAsset.update({ where: { releaseId: build.id }, data: { sha256Checksum: "e".repeat(64) } });
      return { signerSha256: signer, androidDebugCertificate: false };
    });
    try {
      await expect(verifyDraftApk(admin, build.id)).rejects.toMatchObject({ code: "DRAFT_NOT_FOUND" });
      expect(inspect).not.toHaveBeenCalled();
      await expect(verifyDraftApk(owner, build.id)).rejects.toMatchObject({ code: "DRAFT_CHANGED" });
      expect(await prisma.buildAsset.findUniqueOrThrow({ where: { releaseId: build.id } }))
        .toMatchObject({ signerSha256: null, androidDebugCertificate: null });
      expect(await prisma.auditLog.count({ where: { targetId: build.id, action: "release.certificate_verified" } })).toBe(0);
    } finally { inspect.mockRestore(); }
  });

  it("records a rechecked debug certificate once without allowing Explore or changing a published build", async () => {
    const build = await draft(projectId, null);
    const inspect = vi.spyOn(storedApk, "verifyStoredApk").mockResolvedValue({ signerSha256: signer, androidDebugCertificate: true });
    try {
      await expect(verifyDraftApk(owner, build.id)).resolves.toMatchObject({ androidDebugCertificate: true });
      await expect(verifyDraftApk(owner, build.id)).resolves.toMatchObject({ androidDebugCertificate: true });
      await expect(publishRelease(owner, build.id, input("PUBLIC"))).rejects.toMatchObject({ code: "APK_DEBUG_CERTIFICATE" });
      await publishRelease(owner, build.id, input("UNLISTED"));
      await expect(verifyDraftApk(owner, build.id)).rejects.toMatchObject({ code: "DRAFT_NOT_FOUND" });
      expect(inspect).toHaveBeenCalledTimes(1);
    } finally { inspect.mockRestore(); }
  });

  it("does not grant beta access from an app-wide invitation or a page view", async () => {
    const userId = await person();
    const listing = await publish();
    const pending = await publish(input("PUBLIC"));
    await prisma.inviteLink.create({ data: {
      projectId, createdById: owner, label: "App", tokenHash: randomUUID(), inviteClaims: { create: { userId, grantedAt: new Date() } },
    } });
    expect(pending.review).toBe("PENDING");
    await expect(joinBeta(pending.id, userId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await getTesterRelease(pending.releaseId, userId)).toBeNull();
    expect((await getTesterRelease(listing.releaseId, userId))?.decision).toMatchObject({ canViewMetadata: false, canDownload: false, canSubmitFeedback: false });
    expect(await getAccessibleReleasesForUser(userId, projectId)).toEqual([]);
    expect(await prisma.betaEnrollment.count({ where: { userId } })).toBe(0);
    await joinBeta(listing.id, userId);
    expect((await getAccessibleReleasesForUser(userId, projectId)).map(r => r.id)).toEqual([listing.releaseId]);
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "false");
    try {
      expect(await getTesterRelease(listing.releaseId, userId)).toBeNull();
    } finally { vi.stubEnv("PUBLIC_BETAS_ENABLED", "true"); }
  });

  it("serializes the last place; revocation blocks re-entry without freeing a seat", async () => {
    const listing = await publish(input("UNLISTED", 1));
    const users = await Promise.all(Array.from({ length: 7 }, person));
    const results = await Promise.allSettled(users.map(id => joinBeta(listing.id, id)));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected" && result.reason.code === "BETA_FULL")).toHaveLength(6);
    const [enrolled] = await prisma.betaEnrollment.findMany({ where: { releaseId: listing.releaseId } });
    expect(await joinBeta(listing.id, enrolled.userId)).toMatchObject({ joined: false });
    await prisma.testerAccess.update({ where: { projectId_userId: { projectId, userId: enrolled.userId } }, data: { revokedAt: new Date() } });
    await expect(joinBeta(listing.id, enrolled.userId)).rejects.toMatchObject({ code: "TESTER_REVOKED" });
    expect((await getTesterRelease(listing.releaseId, enrolled.userId))?.decision.canDownload).toBe(false);
    await expect(joinBeta(listing.id, await person())).rejects.toMatchObject({ code: "BETA_FULL" });
  });

  it("allocates every available spot exactly once under contention", async () => {
    const listing = await publish(input("UNLISTED", 6));
    const users = await Promise.all(Array.from({ length: 10 }, person));
    const results = await Promise.allSettled(users.map(id => joinBeta(listing.id, id)));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(6);
    expect(results.filter(result => result.status === "rejected" && result.reason.code === "BETA_FULL")).toHaveLength(4);
    expect(await prisma.betaEnrollment.count({ where: { releaseId: listing.releaseId } })).toBe(6);
  });

  async function review(id: string, action: string, reportId?: string) {
    const current = await prisma.betaListing.findUniqueOrThrow({ where: { id } });
    const input = reviewInput.parse({ action, updatedAt: current.updatedAt.toISOString(), note: "Manual review", reportId });
    return reviewBeta(id, admin, input);
  }

  const listingDetails = { publisherName: "Studio", category: "GAMES", testingFocus: "Try a second playthrough." };

  it("reviews the exact submitted revision, keeping the previous snapshot and tester access until approval", async () => {
    const app = await project();
    const tester = await person();
    const { id, releaseId, updatedAt } = await publish(input("PUBLIC", 1), app);
    const current = () => prisma.betaListing.findUniqueOrThrow({ where: { id }, include: { revision: true } });
    const stamp = async () => (await current()).updatedAt.toISOString();
    const submit = async (category: string) => manageBeta(id, owner, manageInput.parse({
      action: "resubmit", updatedAt: await stamp(), consent: true, details: { ...listingDetails, category },
    }));
    const decide = async (action: string) => reviewBeta(id, admin, reviewInput.parse({
      action, updatedAt: await stamp(), revision: true, note: "Check the category",
    }));
    expect(reviewInput.safeParse({ action: "requestChanges", updatedAt: await stamp() }).success).toBe(false);
    await submit("TOOLS");
    await expect(reviewBeta(id, admin, { action: "approve", updatedAt: updatedAt.toISOString() }))
      .rejects.toMatchObject({ code: "BETA_CHANGED" });
    await expect(decide("approve")).rejects.toMatchObject({ code: "BETA_CHANGED" });
    await review(id, "requestChanges");
    expect(await current()).toMatchObject({ review: "REJECTED", changesRequested: true, reviewNote: "Manual review" });
    await submit("GAMES");
    expect(await current()).toMatchObject({ review: "PENDING", changesRequested: false, reviewNote: null, revision: null });
    await review(id, "approve");
    await joinBeta(id, tester);
    await prisma.appProject.update({ where: { id: app }, data: { description: "New description" } });
    await submit("SOCIAL");
    const stale = await stamp();
    await submit("TOOLS");
    await expect(reviewBeta(id, admin, { action: "approve", updatedAt: stale, revision: true }))
      .rejects.toMatchObject({ code: "BETA_CHANGED" });
    await expect(review(id, "approve")).rejects.toMatchObject({ code: "BETA_CHANGED" });
    const queue = await getReviewPage({ view: "pending" });
    expect(queue.items.find(item => item.listing.id === id)).toMatchObject({
      isUpdate: true, profileChanged: false,
      listing: { review: "PENDING", category: "TOOLS", description: "New description", updatedAt: (await current()).updatedAt },
    });
    for (const action of ["requestChanges", "reject"] as const) {
      await decide(action);
      expect(await current()).toMatchObject({ review: "APPROVED", reviewNote: "Manual review",
        revision: { status: action === "reject" ? "REJECTED" : "CHANGES_REQUESTED", reviewNote: "Check the category" } });
      await expect(decide("approve")).rejects.toMatchObject({ code: "BETA_CHANGED" });
      await submit("TOOLS");
      const live = await getBetaDetail(id, tester);
      expect(live).toMatchObject({ releaseId, description: "Test with us", category: "GAMES", joined: true, seats: "full" });
      expect(live).not.toHaveProperty("revision");
    }
    await decide("approve");
    expect(await current()).toMatchObject({ review: "APPROVED", revision: null, category: "TOOLS", description: "New description" });
    expect(await getBetaDetail(id, tester)).toMatchObject({ releaseId, joined: true, seats: "full", category: "TOOLS" });
    expect((await getTesterRelease(releaseId, tester))?.decision.canDownload).toBe(true);
    await expect(decide("approve")).rejects.toMatchObject({ code: "BETA_CHANGED" });
  });

  it("refuses approval of missing media and never applies a rejected update after a suspension", async () => {
    const { id } = await publish(input("PUBLIC"), await project());
    await prisma.betaListing.update({ where: { id }, data: { mediaIds: ["missing"] } });
    await expect(review(id, "approve")).rejects.toMatchObject({ code: "BETA_MEDIA_MISSING" });
    const current = () => prisma.betaListing.findUniqueOrThrow({ where: { id }, include: { revision: true } });
    const submit = async () => manageBeta(id, owner, manageInput.parse({
      action: "resubmit", updatedAt: (await current()).updatedAt.toISOString(), consent: true, details: listingDetails,
    }));
    await submit();
    await review(id, "approve");
    await submit();
    await prisma.betaListingRevision.update({ where: { listingId: id }, data: { mediaIds: ["missing"] } });
    await expect(reviewBeta(id, admin, { action: "approve", revision: true, updatedAt: (await current()).updatedAt.toISOString() }))
      .rejects.toMatchObject({ code: "BETA_MEDIA_MISSING" });
    expect(await getBetaDetail(id)).not.toBeNull();
    await review(id, "suspend");
    expect(await current()).toMatchObject({ revision: null, review: "SUSPENDED" });
  });
  async function changeInput(releaseId: string, mode: "PRIVATE" | "PUBLIC" | "UNLISTED", maxSeats: number | null = null) {
    const release = await prisma.release.findUniqueOrThrow({
      where: { id: releaseId }, include: { accessPolicy: true, betaListing: true },
    });
    return visibilityInput.parse({
      mode, consent: true, revision: visibilityRevision(release),
      ...(mode === "PRIVATE" ? {} : { details: listingDetails, maxSeats, closesAt: null }),
    });
  }

  it("never pins Android Debug keys through publish, visibility changes or review", async () => {
    const app = await project();
    const { id: releaseId } = await draft(app);
    await prisma.buildAsset.update({ where: { releaseId }, data: { androidDebugCertificate: true } });
    const blocked = { code: "APK_DEBUG_CERTIFICATE" };
    await expect(publishRelease(owner, releaseId, input("PUBLIC"))).rejects.toMatchObject(blocked);
    await publishRelease(owner, releaseId, input("UNLISTED"));
    await expect(changeVisibility(owner, releaseId, await changeInput(releaseId, "PUBLIC"))).rejects.toMatchObject(blocked);
    expect(await prisma.betaListing.findUnique({ where: { releaseId } })).toMatchObject({ mode: "UNLISTED" });
    const pending = await publish(input("PUBLIC"), app);
    await prisma.buildAsset.update({ where: { releaseId: pending.releaseId }, data: { androidDebugCertificate: null } });
    await expect(review(pending.id, "approve")).rejects.toMatchObject({ code: "SIGNER_REQUIRED" });
    await prisma.buildAsset.update({ where: { releaseId: pending.releaseId }, data: { androidDebugCertificate: true } });
    await expect(review(pending.id, "approve")).rejects.toMatchObject(blocked);
    const stored = await prisma.appProject.findUniqueOrThrow({ where: { id: app } });
    expect(stored.approvedSignerSha256).toBeNull();
    expect(await prisma.betaPackage.findUnique({ where: { packageName: stored.androidPackageName! } })).toBeNull();
  });

  it("opens a private APK for review while preserving earlier grants, history and tester identities", async () => {
    const app = await project();
    const { id: releaseId } = await draft(app);
    const userId = await person(), other = await person(), late = await person();
    const token = randomUUID();
    const original = await prisma.release.update({
      where: { id: releaseId }, data: {
        status: "PUBLISHED", accessPolicy: { create: { requireInviteAcceptance: true, allowPreviousReleases: true } },
        downloadEvents: { create: { userId } },
        feedbackReports: { create: { userId, severity: "LOW", title: "Test", description: "Test results" } },
        inviteLinks: { create: { projectId: app, createdById: owner, label: "Private", tokenHash: hashInviteToken(token) } },
      }, include: { project: true, buildAsset: true },
    });
    await claimInvite(token, userId);
    const request = await changeInput(releaseId, "PUBLIC", 1);
    await expect(changeVisibility(other, releaseId, request)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const changes = await Promise.allSettled([1, 2].map(() => changeVisibility(owner, releaseId, request)));
    expect(changes.filter(x => x.status === "fulfilled")).toHaveLength(1);
    const pending = await prisma.betaListing.findUniqueOrThrow({ where: { releaseId } });
    expect(pending).toMatchObject({ review: "PENDING", privateGrantsUntil: expect.any(Date) });
    expect(await getBetaDetail(pending.id)).toBeNull();
    expect(await getTesterRelease(releaseId, other)).toBeNull();
    expect((await getTesterRelease(releaseId, userId))?.decision.canDownload).toBe(true);
    expect((await getAccessibleReleasesForUser(userId, app)).map(r => r.id)).toEqual([releaseId]);
    await expect(claimInvite(token, other)).rejects.toMatchObject({ code: "INVITE_NOT_FOUND" });
    await review(pending.id, "approve");
    const catalog = await getExplore(exploreFilters({ q: run }));
    expect(catalog!.cards.map(row => row.id)).toContain(pending.id);
    const library = await getExplore(exploreFilters({ q: run }), userId);
    expect(library!.cards.find(card => card.id === pending.id)?.joined).toBe(true);
    expect(await getBetaDetail(pending.id, userId)).toMatchObject({ joined: true, remaining: 1 });
    expect((await joinBeta(pending.id, userId)).joined).toBe(false);
    await prisma.inviteLink.create({ data: {
      projectId: app, createdById: owner, label: "Other version", tokenHash: randomUUID(),
      inviteClaims: { create: { userId: late, grantedAt: new Date() } },
    } });
    expect((await getTesterRelease(releaseId, late))?.decision.canDownload).toBe(false);
    expect((await joinBeta(pending.id, other)).joined).toBe(true);
    await expect(joinBeta(pending.id, late)).rejects.toMatchObject({ code: "BETA_FULL" });
    const visible = await getReleaseForOwner(original.project.slug, releaseId, owner);
    expect(visible).toMatchObject({
      id: releaseId, publishedAt: original.publishedAt, buildAsset: original.buildAsset,
      analytics: { claims: 1, grantedPlaces: 1 }, _count: { enrollments: 1 },
    });
    expect(visible!.feedbackReports).toHaveLength(1);
    expect(visible!.downloadEvents).toHaveLength(1);
    expect(await getReleaseTesterCount(visible!)).toBe(2);
    const report = await prisma.betaReport.create({ data: { userId, listingId: pending.id, reason: "OTHER", details: "Review" } });
    await changeVisibility(owner, releaseId, await changeInput(releaseId, "UNLISTED"));
    const link = await prisma.betaListing.findUniqueOrThrow({ where: { releaseId } });
    expect(link.id).not.toBe(pending.id);
    expect(await getBetaDetail(pending.id)).toBeNull();
    expect(await getBetaDetail(link.id, other)).toMatchObject({ joined: true, mode: "UNLISTED" });
    expect((await getExplore(exploreFilters({ q: run })))!.cards.map(r => r.id)).not.toContain(link.id);
    expect((await prisma.betaReport.findUniqueOrThrow({ where: { id: report.id } })).listingId).toBe(link.id);
    await changeVisibility(owner, releaseId, await changeInput(releaseId, "PRIVATE"));
    expect(await getBetaDetail(link.id)).toBeNull();
    await expect(joinBeta(link.id, await person())).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await getReleaseForOwner(original.project.slug, releaseId, owner))?.betaListing).toBeNull();
    for (const id of [userId, other]) expect((await getTesterRelease(releaseId, id))?.decision.canDownload).toBe(true);
    await claimInvite(token, await person());
    await expect(changeVisibility(owner, releaseId, request)).rejects.toMatchObject({ code: "BETA_CHANGED" });
  });

  it("counts an admission committed while a visibility change waits for the listing lock", async () => {
    const { id, releaseId } = await publish(input("UNLISTED", 3), await project());
    await joinBeta(id, await person());
    const next = await person();
    const request = await changeInput(releaseId, "PUBLIC", 1);
    const admission = Promise.withResolvers<void>();
    const committing = prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "BetaListing" WHERE id = ${id} FOR UPDATE`;
      admission.resolve();
      await tx.betaEnrollment.create({ data: { releaseId, userId: next, source: "OPEN" } });
      await tx.$executeRaw`SELECT pg_sleep(0.15)`;
    });
    await admission.promise;
    await Promise.all([
      committing,
      expect(changeVisibility(owner, releaseId, request)).rejects.toMatchObject({ code: "BETA_CAPACITY" }),
    ]);
    expect(await getBetaDetail(id)).toMatchObject({ mode: "UNLISTED", remaining: 1 });
  });

  it("preserves SGT and earlier enrollments during review; rejects stale, restricted and suspended changes", async () => {
    const app = await project();
    const { id, releaseId } = await publish(input("UNLISTED", 3, true), app);
    const tester = await person();
    await prisma.betaEnrollment.create({ data: { releaseId, userId: tester, source: "OPEN" } });
    const submit = await changeInput(releaseId, "PUBLIC");
    expect(visibilityInput.safeParse({ ...submit, consent: false }).success).toBe(false);
    expect(visibilityInput.safeParse({ ...submit, review: "APPROVED" }).success).toBe(false);
    await changeVisibility(owner, releaseId, submit);
    expect(await getBetaDetail(id)).toBeNull();
    const pub = await prisma.betaListing.findUniqueOrThrow({ where: { releaseId } });
    expect(pub.review).toBe("PENDING");
    const requirements = (await getTesterRelease(releaseId, tester))!.decision;
    expect(requirements.canViewMetadata).toBe(true);
    expect(requirements.canDownload).toBe(false);
    expect(requirements.reasons.map(reason => reason.code)).toContain("SGT_VERIFICATION_REQUIRED");
    expect(await resolveWalletSgtContext({ releaseId }, tester)).toBe("release:" + releaseId);
    await expect(resolveWalletSgtContext({ releaseId }, await person())).rejects.toMatchObject({ code: "SGT_CONTEXT_NOT_REQUIRED" });
    await review(pub.id, "approve");
    await expect(joinBeta(pub.id, await person())).rejects.toMatchObject({ code: "WALLET_REQUIRED" });
    await review(pub.id, "suspend");
    await expect(changeVisibility(owner, releaseId, await changeInput(releaseId, "PRIVATE"))).rejects.toMatchObject({ code: "APP_SUSPENDED" });
    await review(pub.id, "restore");
    expect(await getTesterRelease(releaseId, tester)).toBeNull();
    await expect(changeVisibility(owner, releaseId, await changeInput(releaseId, "UNLISTED"))).rejects.toMatchObject({ code: "REAPPROVAL_REQUIRED" });
    await review(pub.id, "approve");
    await changeVisibility(owner, releaseId, await changeInput(releaseId, "PRIVATE"));
    const before = await changeInput(releaseId, "PUBLIC");
    await prisma.accessPolicy.update({ where: { releaseId }, data: {
      requireLinkedWallet: true, walletEntries: { create: { address: "private" } },
    } });
    await expect(changeVisibility(owner, releaseId, before)).rejects.toMatchObject({ code: "BETA_CHANGED" });
    await expect(changeVisibility(owner, releaseId, await changeInput(releaseId, "PUBLIC"))).rejects.toMatchObject({ code: "PRIVATE_AUDIENCE" });
    expect(await getBetaDetail(pub.id)).toBeNull();
  });

  it("only lists explicitly approved public versions, hides private data and freezes the submitted profile", async () => {
    const app = await project();
    const unlisted = await publish(input(), app);
    const beta = await publish(input("PUBLIC"), app);
    const all = async () => (await getExplore(exploreFilters({ q: run })))!.cards;
    expect(await getBetaDetail(unlisted.id)).toMatchObject({ name: "Beta " + run });
    expect(await getBetaDetail(beta.id)).toBeNull();
    expect((await all()).map(card => card.id)).not.toContain(unlisted.id);
    expect((await all()).map(card => card.id)).not.toContain(beta.id);
    const approve = { updatedAt: beta.updatedAt.toISOString(), action: "approve" as const };
    await expect(reviewBeta(beta.id, owner, approve)).rejects.toMatchObject({ code: "ADMIN_REQUIRED" });
    await reviewBeta(beta.id, admin, approve);
    await expect(reviewBeta(beta.id, admin, approve)).rejects.toMatchObject({ code: "BETA_CHANGED" });
    await review(beta.id, "feature");
    await prisma.appProject.update({ where: { id: app }, data: { name: "Not approved", description: "Not reviewed" } });
    const cards = await all();
    expect(cards[0]).toMatchObject({ name: "Beta " + run, description: "Test with us", featured: true, audience: "ANDROID" });
    expect(JSON.stringify(cards)).not.toMatch(/@example|storageKey|sha256|reviewNote|userId|releaseId|Not reviewed|Not approved/i);
    expect((await getExplore(exploreFilters({ q: run, access: "SGT" })))!.cards.map(row => row.id)).not.toContain(beta.id);
    const user = await person();
    await joinBeta(beta.id, user);
    expect((await getTesterRelease(beta.releaseId, user))?.release.project.name).toBe("Beta " + run);
    await review(beta.id, "unfeature");
    const later = await publish(input("PUBLIC", 1), app);
    await review(later.id, "approve");
    expect((await all()).map(card => card.id)).not.toContain(beta.id);
    await joinBeta(later.id, user);
    expect((await getExplore(exploreFilters({ q: "Not approved" })))!.cards.map(row => row.id)).not.toContain(later.id);
  });

  it("paginates only the latest public build, filters literally and omits revoked projects", async () => {
    const userId = await person();
    const q = "Catalog " + randomUUID();
    const apps = [];
    for (let i = 0; i < 13; i++) {
      const app = await project();
      await prisma.appProject.update({ where: { id: app }, data: { name: q + (i === 0 ? " %_" : " ") + i } });
      const item = await publish(input("PUBLIC"), app);
      await review(item.id, "approve");
      apps.push({ app, item });
    }
    const first = await getExplore(exploreFilters({ q: q.toLowerCase(), category: "GAMES", access: "ANDROID" }));
    expect(first).toMatchObject({ count: 13, page: 1, pages: 2 });
    expect(first!.cards).toHaveLength(12);
    const last = await getExplore(exploreFilters({ q, page: "999" }));
    expect(last).toMatchObject({ page: 2, pages: 2, count: 13 });
    expect(last!.cards.map(c => c.id)).toEqual([apps[0].item.id]);
    expect((await getExplore(exploreFilters({ q: q + " %_" })))!.count).toBe(1);
    expect((await getExplore(exploreFilters({ q, access: "WALLET" })))!.count).toBe(0);
    expect((await getExplore(exploreFilters({ q, category: "TOOLS" })))!.count).toBe(0);
    await prisma.testerAccess.create({ data: { userId, projectId: apps[0].app, revokedAt: new Date() } });
    expect((await getExplore(exploreFilters({ q }), userId))!.count).toBe(12);
    const later = await publish(input("PUBLIC", 1, true), apps[1].app);
    await review(later.id, "approve");
    const grouped = await getExplore(exploreFilters({ q, access: "SGT" }));
    expect(grouped!.cards.map(c => c.id)).toEqual([later.id]);
    await prisma.betaListing.update({ where: { id: later.id }, data: { closedAt: new Date() } });
    expect((await getExplore(exploreFilters({ q, access: "ANDROID" })))!.count).toBe(12);
    await prisma.betaListing.update({ where: { id: later.id }, data: { closedAt: null } });
    await prisma.betaEnrollment.create({ data: { userId, releaseId: later.releaseId, source: "OPEN" } });
    expect((await getExplore(exploreFilters({ q })))!.count).toBe(12);
    expect((await getExplore(exploreFilters({ q }), userId))!.count).toBe(11);
  }, 30_000);

  it("rejects a signer substitution, including across projects and two already-pending submissions", async () => {
    const packageName = "test.seekerhub.continuity" + run.replaceAll("-", "");
    const app = await project(packageName);
    const second = await project(packageName);
    const beta = await publish(input("PUBLIC"), app);
    const candidate = await draft(second, "b".repeat(64));
    await publishRelease(owner, candidate.id, input("PUBLIC"));
    const wrong = await prisma.betaListing.findUniqueOrThrow({ where: { releaseId: candidate.id } });
    await review(beta.id, "approve");
    await expect(review(wrong.id, "approve")).rejects.toMatchObject({ code: "SIGNER_MISMATCH" });
    expect(await getBetaDetail(wrong.id)).toBeNull();
    const mismatch = await draft(app, "b".repeat(64));
    await expect(publishRelease(owner, mismatch.id, input("PUBLIC"))).rejects.toMatchObject({ code: "SIGNER_MISMATCH" });
    const recreated = await draft(await project(packageName), "c".repeat(64));
    await expect(publishRelease(owner, recreated.id, input())).rejects.toMatchObject({ code: "SIGNER_MISMATCH" });
  });

  it("keeps rejected resubmissions hidden and suspends the whole app until manually restored", async () => {
    const userId = await person();
    const app = await project();
    const beta = await publish(input("PUBLIC"), app);
    const link = await publish(input(), app);
    await review(beta.id, "reject");
    const rejected = await prisma.betaListing.findUniqueOrThrow({ where: { id: beta.id } });
    expect(rejected).toMatchObject({ review: "REJECTED", reviewNote: "Manual review" });
    const details = { publisherName: "Revised Studio", category: "TOOLS", testingFocus: "Try the new workspace." } as const;
    const revision = { action: "resubmit", updatedAt: rejected.updatedAt.toISOString(), consent: true, details } as const;
    expect(manageInput.safeParse({ ...revision, consent: false }).success).toBe(false);
    expect(manageInput.safeParse({ ...revision, details: { ...details, review: "APPROVED" } }).success).toBe(false);
    expect(manageInput.safeParse({ ...revision, details: { ...details, mode: "UNLISTED" } }).success).toBe(false);
    expect(manageInput.safeParse({ ...revision, action: "close" }).success).toBe(false);
    await expect(manageBeta(beta.id, userId, revision)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await manageBeta(beta.id, owner, manageInput.parse(revision));
    await expect(manageBeta(beta.id, owner, revision)).rejects.toMatchObject({ code: "BETA_CHANGED" });
    expect(await prisma.betaListing.findUniqueOrThrow({ where: { id: beta.id } })).toMatchObject({
      ...details, mode: "PUBLIC", review: "PENDING", reviewNote: null, releaseId: rejected.releaseId,
    });
    expect(await getBetaDetail(beta.id)).toBeNull();
    await review(beta.id, "approve");
    await joinBeta(beta.id, userId);
    await joinBeta(link.id, userId);
    const report = await prisma.betaReport.create({ data: { userId, listingId: beta.id, reason: "UNSAFE", details: "Suspicious request" } });
    await expect(review(link.id, "resolve", report.id)).rejects.toMatchObject({ code: "BETA_CHANGED" });
    await review(beta.id, "suspend");
    expect(await getTesterRelease(beta.releaseId, userId)).toBeNull();
    expect(await getTesterRelease(link.releaseId, userId)).toBeNull();
    expect(await getBetaDetail(link.id)).toBeNull();
    await expect(joinBeta(link.id, await person())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await review(beta.id, "resolve", report.id);
    await expect(review(beta.id, "resolve", report.id)).rejects.toMatchObject({ code: "BETA_CHANGED" });
    await review(beta.id, "restore");
    expect(await getBetaDetail(beta.id)).toBeNull();
    await review(beta.id, "approve");
    expect((await getTesterRelease(beta.releaseId, userId))?.decision.canDownload).toBe(true);
    expect(await prisma.auditLog.count({ where: { actorUserId: admin, targetId: beta.id, action: "beta.suspend" } })).toBe(1);
  });

  it("requires another review for every public version after a hold, even if the reported listing was purged", async () => {
    const app = await project();
    const userId = await person();
    const full = await publish(input("PUBLIC", 1), app);
    await review(full.id, "approve");
    await joinBeta(full.id, userId);
    const affected = await publish(input(), app);
    await review(affected.id, "suspend");
    const { betaSuspendedAt } = await prisma.appProject.findUniqueOrThrow({ where: { id: app } });
    const fields = { projectId: app, suspendedAt: betaSuspendedAt!.toISOString(), note: "Resolved after review" };
    await expect(restoreAfterPurge(admin, fields)).rejects.toMatchObject({ code: "BETA_CHANGED" });
    await prisma.release.delete({ where: { id: affected.releaseId } });
    await expect(restoreAfterPurge(userId, fields)).rejects.toMatchObject({ code: "ADMIN_REQUIRED" });
    await restoreAfterPurge(admin, fields);
    expect(await getTesterRelease(full.releaseId, userId)).toBeNull();
    expect(await getBetaDetail(full.id)).toBeNull();
    await expect(restoreAfterPurge(admin, fields)).rejects.toMatchObject({ code: "BETA_CHANGED" });
    await review(full.id, "approve");
    expect((await getTesterRelease(full.releaseId, userId))?.decision.canDownload).toBe(true);
    await expect(joinBeta(full.id, await person())).rejects.toMatchObject({ code: "BETA_FULL" });
  });

  it("does not consume a place until SGT is current and checks it again for downloads", async () => {
    const listing = await publish(input("UNLISTED", 1, true));
    const userId = await person();
    await expect(joinBeta(listing.id, userId)).rejects.toMatchObject({ code: "WALLET_REQUIRED" });
    const wallet = await prisma.wallet.create({ data: { address: randomUUID(), verifiedAt: new Date(), userId, seekerGenesisVerifiedAt: new Date(0), seekerGenesisVerificationExpiresAt: new Date(1) } });
    await expect(joinBeta(listing.id, userId)).rejects.toMatchObject({ code: "SGT_VERIFICATION_EXPIRED" });
    expect(await prisma.betaEnrollment.count({ where: { releaseId: listing.releaseId } })).toBe(0);
    await prisma.wallet.update({ where: { id: wallet.id }, data: { seekerGenesisVerifiedAt: new Date(), seekerGenesisVerificationExpiresAt: new Date(Date.now() + 60_000) } });
    expect(await joinBeta(listing.id, userId)).toMatchObject({ joined: true });
    expect((await getTesterRelease(listing.releaseId, userId))?.decision.canDownload).toBe(true);
    await prisma.wallet.update({ where: { id: wallet.id }, data: { seekerGenesisVerificationExpiresAt: new Date(1) } });
    expect((await getTesterRelease(listing.releaseId, userId))?.decision.canDownload).toBe(false);
  });

  it("owner closure and expiry preserve participants, archives do not", async () => {
    const listing = await publish();
    const userId = await person();
    await joinBeta(listing.id, userId);
    const close = { action: "close" as const, updatedAt: listing.updatedAt.toISOString() };
    await expect(manageBeta(listing.id, userId, close)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await manageBeta(listing.id, owner, close);
    await expect(manageBeta(listing.id, owner, close)).rejects.toMatchObject({ code: "BETA_CHANGED" });
    await expect(joinBeta(listing.id, await person())).rejects.toMatchObject({ code: "BETA_CLOSED" });
    expect((await getTesterRelease(listing.releaseId, userId))?.decision.canDownload).toBe(true);
    const closed = await prisma.betaListing.findUniqueOrThrow({ where: { id: listing.id } });
    await manageBeta(listing.id, owner, { action: "reopen", updatedAt: closed.updatedAt.toISOString() });
    await joinBeta(listing.id, await person());
    await prisma.betaListing.update({ where: { id: listing.id }, data: { closesAt: new Date(0) } });
    await expect(joinBeta(listing.id, await person())).rejects.toMatchObject({ code: "BETA_CLOSED" });
    expect((await getTesterRelease(listing.releaseId, userId))?.decision.canSubmitFeedback).toBe(true);
    await prisma.release.update({ where: { id: listing.releaseId }, data: { status: "ARCHIVED" } });
    expect(await getTesterRelease(listing.releaseId, userId)).toBeNull();
  });
});
