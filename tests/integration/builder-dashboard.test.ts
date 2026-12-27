import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

// Only via scripts/with-review-env.mjs on a migrated disposable database.
const integration = process.env.RUN_INTEGRATION_TESTS === "true" ? describe : describe.skip;

function assertDisposableEnvironment() {
  if (process.env.NODE_ENV === "production") throw new Error("Never run dashboard tests in production.");
  for (const name of ["DATABASE_URL", "DIRECT_DATABASE_URL", "BETTER_AUTH_URL", "NEXT_PUBLIC_APP_URL",
    "S3_ENDPOINT", "SOLANA_RPC_URL", "NEXT_PUBLIC_SOLANA_RPC_URL"]) {
    const url = new URL(process.env[name] ?? "http://missing.invalid");
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
      throw new Error(`${name} must point to loopback; use scripts/with-review-env.mjs.`);
    }
    if (name.includes("DATABASE_URL") && (!/^postgres(ql)?:$/.test(url.protocol)
      || !url.pathname.toLowerCase().includes("test") || url.search)) {
      throw new Error(`${name} must name a disposable PostgreSQL test database without URL overrides.`);
    }
  }
}

integration("builder dashboard on disposable PostgreSQL", () => {
  it("isolates historical counts by owner and deduplicates views separately from identities", async () => {
    assertDisposableEnvironment();
    const { prisma } = await import("@/src/lib/db");
    const { getBuilderDashboard } = await import("@/src/features/projects/queries");
    const owner = randomUUID(), other = randomUUID(), account = randomUUID(), guest = randomUUID();
    const ids = [owner, other, account, guest];
    const now = new Date();
    await prisma.user.createMany({ data: ids.map((id) => ({
      id, name: "Dashboard test", email: `${id}@example.test`, isAnonymous: id === guest,
    })) });
    try {
      const project = randomUUID(), archived = randomUUID(), foreign = randomUUID();
      await prisma.appProject.createMany({ data: [project, archived, foreign].map((id) => ({
        id, slug: id, name: "Dashboard", ownerId: id === foreign ? other : owner,
        deletedAt: id === archived ? now : null,
      })) });
      const live = randomUUID(), deleted = randomUUID(), retained = randomUUID(), outside = randomUUID();
      await prisma.release.createMany({ data: [
        { id: live, projectId: project }, { id: deleted, projectId: project, deletedAt: now },
        { id: retained, projectId: archived }, { id: outside, projectId: foreign },
      ].map((release, index) => ({
        ...release, versionCode: index + 1, versionName: "test", changelog: "Dashboard",
        createdById: release.id === outside ? other : owner,
      })) });
      const first = randomUUID(), closed = randomUUID(), unrelated = randomUUID();
      await prisma.inviteLink.createMany({ data: [
        { id: first, projectId: project, createdById: owner },
        { id: closed, projectId: archived, createdById: owner, revokedAt: now },
        { id: unrelated, projectId: foreign, createdById: other },
      ].map((link) => ({ ...link, label: "Dashboard", tokenHash: randomUUID() })) });
      await prisma.inviteClaim.createMany({ data: [
        { inviteLinkId: first, userId: account, grantedAt: now },
        { inviteLinkId: closed, userId: account, grantedAt: now },
        { inviteLinkId: first, userId: guest },
        { inviteLinkId: closed, userId: guest, grantedAt: now, revokedAt: now },
        { inviteLinkId: first, userId: other, revokedAt: now },
        { inviteLinkId: unrelated, userId: guest, grantedAt: now },
      ] });
      const events = [
        { releaseId: live, userId: account }, { releaseId: live, userId: account },
        { releaseId: live, userId: null }, { releaseId: deleted, userId: account },
        { releaseId: retained, userId: guest }, { releaseId: outside, userId: other },
      ];
      await prisma.releaseViewEvent.createMany({ data: events });
      await prisma.downloadEvent.createMany({ data: events });
      await prisma.feedbackReport.createMany({ data: [retained, outside].map((releaseId) => ({
        releaseId, userId: account, title: "Test", description: "Dashboard", severity: "LOW" as const,
      })) });

      expect((await getBuilderDashboard(owner)).stats).toEqual({
        projectCount: 1, releaseCount: 1, retainedProjectCount: 2, retainedReleaseCount: 3,
        claims: 5, pendingClaims: 1, revokedClaims: 2, grantedPlaces: 2, occupiedPlaces: 3, uniqueTesters: 1,
        uniqueViews: 3, viewers: { accounts: 1, guests: 1, total: 2 },
        downloads: 5, uniqueDownloaders: 2, downloaders: { accounts: 1, guests: 1, total: 2 }, feedback: 1,
      });
      expect((await getBuilderDashboard(account)).stats).toMatchObject({
        claims: 0, downloads: 0, uniqueViews: 0, uniqueDownloaders: 0, viewers: { total: 0 }, feedback: 0,
      });
      const { betaSummaries, buildProgress, nextStep } = await import("@/src/features/projects/beta-progress");
      const { uploadCapacity } = await import("@/src/lib/upload-capacity");
      const profile = await prisma.builderProfile.create({ data: { userId: owner } });
      const apk = 250n * 1024n ** 2n;
      expect(uploadCapacity({ ...profile, usedStorageBytes: apk + 8n * 1024n ** 2n, reservedStorageBytes: apk }).effectiveBytes).toBe(apk);
      await prisma.testCheck.createMany({ data: [
        { userId: guest, releaseId: live, task: 1 }, { userId: guest, releaseId: live, task: 3 },
        { userId: account, releaseId: live, task: 1 },
      ] });
      expect(await buildProgress({ id: live, changelog: "- [ ] Start\n- [ ] Finish" }))
        .toEqual({ requested: 1, started: 2, complete: 1, tasks: 2 });
      const base = { releaseId: live, userId: guest, title: "Test", description: "Stops", severity: "CRITICAL" as const, type: "BUG" as const };
      await prisma.feedbackReport.createMany({ data: [base, { ...base, status: "READY_TO_RETEST" }, { ...base, type: "IDEA" }] });
      await prisma.feedbackReport.create({ data: {
        ...base, status: "FIXED", retests: { create: [
          { releaseId: live, fixed: false, createdAt: new Date(0) }, { releaseId: live, fixed: true },
        ] },
      } });
      const overview = await betaSummaries(owner);
      expect(overview.size).toBe(1);
      expect(overview.get(project)).toMatchObject({ open: 1, critical: 1, waiting: 1, fixed: 1, confirmed: 1, attempts: 2 });
      expect(nextStep(overview.get(project))).toBe("1 critical issue open");
      expect((await betaSummaries(other, project)).size).toBe(0);
    } finally {
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
  });
});
