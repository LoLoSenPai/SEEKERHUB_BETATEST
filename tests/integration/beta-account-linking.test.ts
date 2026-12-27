import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const integration = process.env.RUN_INTEGRATION_TESTS === "true" ? describe : describe.skip;

integration("guest beta history after account linking", () => {
  let prisma: typeof import("@/src/lib/db").prisma;
  let transferAnonymousAccount: typeof import("@/src/lib/account-linking").transferAnonymousAccount;
  let joinBeta: typeof import("@/src/features/betas/enrollment").joinBeta;
  let queries: typeof import("@/src/features/projects/queries");
  const people: string[] = [];

  beforeAll(async () => {
    // Validate both connections before importing any module that initializes Prisma.
    for (const key of ["DATABASE_URL", "DIRECT_DATABASE_URL"]) {
      const value = process.env[key];
      if (!value && key === "DIRECT_DATABASE_URL") continue;
      const url = URL.canParse(value ?? "") ? new URL(value!) : null;
      if (!url || !["postgres:", "postgresql:"].includes(url.protocol) ||
          !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || !/test/i.test(url.pathname) ||
          ["host", "hostaddr", "dbname"].some(param => url.searchParams.has(param))) {
        throw new Error(`${key} must point to a disposable local PostgreSQL test database.`);
      }
    }
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "true");
    ({ prisma } = await import("@/src/lib/db"));
    ({ transferAnonymousAccount } = await import("@/src/lib/account-linking"));
    ({ joinBeta } = await import("@/src/features/betas/enrollment"));
    queries = await import("@/src/features/projects/queries");
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (!people.length) return;
    await prisma.auditLog.deleteMany({ where: { actorUserId: { in: people } } });
    // The test owner cascades to its projects, releases, listings and report children.
    await prisma.user.deleteMany({ where: { id: { in: people } } });
  });

  async function person(isAnonymous = false) {
    const user = await prisma.user.create({ data: {
      name: "Beta linking test", email: randomUUID() + "@example.test", isAnonymous,
    } });
    people.push(user.id);
    return user.id;
  }

  async function fixture() {
    const owner = await person();
    const guest = await person(true);
    const durable = await person();
    await prisma.builderProfile.create({ data: { userId: owner } });
    const { id: projectId } = await prisma.appProject.create({ data: {
      ownerId: owner, slug: "link-" + randomUUID(), name: "Beta linking",
    } });
    async function build(versionCode: number, privateBuild = false) {
      return prisma.release.create({ data: {
        projectId, createdById: owner, versionCode, versionName: "v" + versionCode, changelog: "Test",
        accessPolicy: { create: { requireInviteAcceptance: privateBuild } },
        buildAsset: { create: {
          storageKey: randomUUID(), bucket: "test", originalFileName: "test.apk", fileSizeBytes: 1200,
          contentType: "application/vnd.android.package-archive", validatedAt: new Date(), sha256Checksum: "f".repeat(64),
        } },
      } });
    }
    async function open(version: number) {
      const release = await build(version);
      return prisma.betaListing.create({ data: {
        releaseId: release.id, mode: "UNLISTED", review: "APPROVED", category: "TOOLS",
        name: "Beta linking", publisherName: "Test", testingFocus: "Save progress", mediaIds: [],
      } });
    }
    const shared = await open(1);
    await joinBeta(shared.id, durable);
    await joinBeta(shared.id, guest);
    const target = await build(3, true);
    // State created by accepting a personal retest, without HTTP session or wallet setup.
    const retest = await prisma.betaEnrollment.create({ data: {
      releaseId: target.id, userId: guest, source: "RETEST",
    } });
    return { guest, durable, projectId, shared, retest, open };
  }

  it("unions OPEN and RETEST access, progress and the original feedback thread without duplicates", async () => {
    const { guest, durable, projectId, shared, retest, open } = await fixture();
    const original = await open(2);
    await joinBeta(original.id, guest);
    const releaseId = original.releaseId;
    const targetReleaseId = retest.releaseId;
    const sharedId = shared.releaseId;
    const fromGuest = new Date("2026-01-02T10:00:00Z");
    const fromDurable = new Date("2026-01-01T10:00:00Z");
    await prisma.testCheck.createMany({ data: [
      { userId: durable, releaseId: sharedId, task: 1, createdAt: fromDurable },
      { userId: guest, releaseId: sharedId, task: 1, createdAt: fromGuest },
      { userId: guest, releaseId: sharedId, task: 2, createdAt: fromGuest },
      { userId: guest, releaseId: targetReleaseId, task: 1, createdAt: fromGuest },
    ] });
    const repliedAt = new Date("2026-01-03T10:00:00Z");
    const testerRepliedAt = new Date("2026-01-03T10:05:00Z");
    const thread = {
      id: true, userId: true, releaseId: true, targetReleaseId: true, status: true,
      repliedAt: true, replyReadAt: true, testerRepliedAt: true, builderReadAt: true,
      messages: { orderBy: { createdAt: "asc" } }, retests: true,
    } as const;
    const report = await prisma.feedbackReport.create({
      data: {
        userId: guest, releaseId, targetReleaseId, title: "Save failed", description: "Lost progress",
        severity: "HIGH", type: "BUG", status: "IN_PROGRESS", builderReply: "Try v3",
        repliedAt, replyReadAt: testerRepliedAt, testerRepliedAt,
        messages: { create: [
          { author: "BUILDER", body: "Try v3", createdAt: repliedAt },
          { author: "TESTER", body: "Still losing progress", createdAt: testerRepliedAt },
        ] },
        retests: { create: { releaseId: targetReleaseId, fixed: false, createdAt: testerRepliedAt } },
      },
      select: thread,
    });
    expect(report.messages).toHaveLength(2);
    expect(report.retests).toHaveLength(1);
    const scope = { release: { projectId } };
    expect(await prisma.betaEnrollment.count({ where: scope })).toBe(4);
    expect((await queries.getTesterRelease(targetReleaseId, durable))?.decision.canViewMetadata).toBe(false);

    await transferAnonymousAccount(guest, durable);

    const enrollments = await prisma.betaEnrollment.findMany({ where: scope });
    expect(enrollments).toHaveLength(3);
    expect(enrollments).toEqual(expect.arrayContaining([
      expect.objectContaining({ releaseId: sharedId, userId: durable, source: "OPEN" }),
      expect.objectContaining({ releaseId, userId: durable, source: "OPEN" }),
      { ...retest, userId: durable },
    ]));
    const checks = await prisma.testCheck.findMany({ where: scope });
    expect(checks).toHaveLength(3);
    expect(checks).toEqual(expect.arrayContaining([
      { userId: durable, releaseId: sharedId, task: 1, createdAt: fromDurable },
      { userId: durable, releaseId: sharedId, task: 2, createdAt: fromGuest },
      { userId: durable, releaseId: targetReleaseId, task: 1, createdAt: fromGuest },
    ]));
    expect(await prisma.feedbackReport.findMany({ where: scope, select: thread })).toEqual([{ ...report, userId: durable }]);
    const visible = await queries.getAccessibleReleasesForUser(durable, projectId);
    expect(visible.filter(build => build.canSubmitFeedback).map(build => build.id).sort())
      .toEqual([sharedId, releaseId, targetReleaseId].sort());
    expect(await queries.getAccessibleReleasesForUser(guest, projectId)).toEqual([]);
    expect(await joinBeta(shared.id, durable)).toMatchObject({ joined: false });
  });

  it.each(["guest", "durable"])("retains a project revocation from the %s side even on shared builds", async side => {
    const { guest, durable, projectId, shared, retest } = await fixture();
    const revokedAt = new Date("2026-01-04T10:00:00Z");
    await prisma.testerAccess.update({
      where: { projectId_userId: { projectId, userId: side === "guest" ? guest : durable } },
      data: { revokedAt },
    });

    await transferAnonymousAccount(guest, durable);

    expect(await prisma.testerAccess.findMany({ where: { projectId }, select: { userId: true, revokedAt: true } }))
      .toEqual([{ userId: durable, revokedAt }]);
    expect(await prisma.betaEnrollment.count({ where: { userId: durable, release: { projectId } } })).toBe(2);
    expect(await queries.getAccessibleReleasesForUser(durable, projectId)).toEqual([]);
    for (const releaseId of [shared.releaseId, retest.releaseId]) {
      expect((await queries.getTesterRelease(releaseId, durable))?.decision).toMatchObject({
        canViewMetadata: false, canDownload: false, canSubmitFeedback: false,
        reasons: [expect.objectContaining({ code: "TESTER_REVOKED" })],
      });
    }
    await expect(joinBeta(shared.id, durable)).rejects.toMatchObject({ code: "TESTER_REVOKED" });
  });
});
