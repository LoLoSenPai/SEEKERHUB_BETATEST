import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

const integration = process.env.RUN_INTEGRATION_TESTS === "true" ? describe : describe.skip;

function assertDisposableDatabase() {
  if (process.env.NODE_ENV === "production") throw new Error("Never run impact tests in production.");
  for (const name of ["DATABASE_URL", "DIRECT_DATABASE_URL"]) {
    const url = new URL(process.env[name] ?? "http://missing.invalid");
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || !/^postgres(ql)?:$/.test(url.protocol)
      || !url.pathname.toLowerCase().includes("test") || url.search) {
      throw new Error(`${name} must be a disposable local PostgreSQL test database without URL overrides.`);
    }
  }
}

integration("community impact on disposable PostgreSQL", () => {
  it("uses UTC event dates, deduplicates testers and counts overlapping activations once", async () => {
    assertDisposableDatabase();
    const { prisma } = await import("@/src/lib/db");
    const { recordTraffic, getImpact } = await import("@/src/features/impact/queries");
    const rollback = new Error("Roll back impact fixtures");
    const now = new Date("2084-03-02T12:00:00Z");
    const start = new Date("2084-02-25T00:00:00Z");
    const old = new Date(start.getTime() - 1);
    const during = new Date("2084-03-01T10:00:00Z");

    await expect(prisma.$transaction(async tx => {
      const owner = randomUUID(), both = randomUUID(), tester = randomUUID(), guest = randomUUID();
      const builder = randomUUID(), idle = randomUUID(), projectId = randomUUID(), releaseId = randomUUID();
      await tx.user.createMany({ data: [owner, both, tester, guest, builder, idle].map(id => ({
        id, email: `${id}@example.test`, name: "Impact test", isAnonymous: id === guest, createdAt: id === owner ? old : start,
      })) });
      await tx.builderProfile.createMany({ data: [both, builder, owner].map(userId => ({ userId, createdAt: during })) });
      await tx.appProject.create({ data: { id: projectId, name: "Impact", slug: projectId, ownerId: owner } });
      const build = { projectId, createdById: owner, versionName: "test", changelog: "Impact", createdAt: old };
      await tx.release.createMany({ data: [
        { ...build, id: releaseId, versionCode: 1, status: "PUBLISHED", publishedAt: old },
        { ...build, versionCode: 2, status: "ARCHIVED", publishedAt: start },
        { ...build, versionCode: 3, status: "DRAFT", publishedAt: during },
      ] });
      await tx.downloadEvent.createMany({ data: [
        { releaseId, userId: both, createdAt: start }, { releaseId, userId: both, createdAt: during },
        { releaseId, userId: guest, createdAt: during }, { releaseId, userId: null, createdAt: during },
        { releaseId, userId: idle, createdAt: now }, { releaseId, userId: owner, createdAt: old },
      ] });
      const reportId = randomUUID();
      const report = { releaseId, severity: "LOW" as const, title: "Test", description: "Test" };
      await tx.feedbackReport.createMany({ data: [
        { ...report, id: reportId, userId: owner, createdAt: old },
        { ...report, userId: tester, createdAt: during },
      ] });
      await tx.feedbackRetest.createMany({ data: [
        { reportId, releaseId, fixed: false, createdAt: start },
        { reportId, releaseId, fixed: true, createdAt: during },
      ] });
      await tx.wallet.createMany({ data: [both, both, guest].map(userId => ({
        userId, address: randomUUID(), verifiedAt: during, seekerGenesisVerifiedAt: userId === guest ? old : during,
      })) });
      await recordTraffic([["home", "x"]], old, tx);
      await recordTraffic([["home", "x"], ["home", "x"], ["click-demo", "x"]], start, tx);
      await recordTraffic([["home", "x"]], start, tx);

      const result = await getImpact("7", now, tx);
      expect(result.totals).toEqual({
        accounts: 4n, builders: 2n, firstTests: 2n, both: 1n, activated: 3n,
        apps: 1n, publications: 1n, testers: 4n, requests: 4n, reports: 1n, retests: 2n, fixed: 1n, sgt: 1n,
        communityTesters: 2n, communityPublishers: 1n, communityApps: 1n, communityFixes: 0n,
      });
      expect(result.traffic.bySource).toEqual([{ source: "x", views: 3n, clicks: 1n }]);
      throw rollback;
    }, { timeout: 15_000 })).rejects.toBe(rollback);
  });
});
