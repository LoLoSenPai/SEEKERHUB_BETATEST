import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

const integration = process.env.RUN_INTEGRATION_TESTS === "true" ? describe : describe.skip;

function assertDisposableEnvironment() {
  if (process.env.NODE_ENV === "production") throw new Error("Never run beta stats tests in production.");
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

integration("publisher beta statistics on disposable PostgreSQL", () => {
  it("counts identities across grants and enrollments without consuming invite capacity", async () => {
    assertDisposableEnvironment();
    const { prisma } = await import("@/src/lib/db");
    const { getBuilderDashboard, getReleaseForOwner } = await import("@/src/features/projects/queries");
    const { getReleaseTesterCount } = await import("@/src/features/projects/builder-stats");
    const owner = randomUUID(), other = randomUUID(), overlap = randomUUID(), linkOnly = randomUUID();
    const openOnly = randomUUID(), retestOnly = randomUUID(), historic = randomUUID(), outsider = randomUUID();
    const pending = randomUUID(), revoked = randomUUID(), now = new Date();
    const ids = [owner, other, overlap, linkOnly, openOnly, retestOnly, historic, outsider, pending, revoked];
    await prisma.user.createMany({ data: ids.map(id => ({
      id, name: "Beta stats", email: `${id}@example.test`, isAnonymous: id === historic,
    })) });
    try {
      const app = randomUUID(), trash = randomUUID(), foreign = randomUUID();
      await prisma.appProject.createMany({ data: [app, trash, foreign].map(id => ({
        id, slug: id, name: "Beta stats", ownerId: id === foreign ? other : owner, deletedAt: id === trash ? now : null,
      })) });
      const privateId = randomUUID(), listed = randomUUID(), unlisted = randomUUID(), outside = randomUUID();
      await prisma.release.createMany({ data: [
        { id: privateId, projectId: app }, { id: listed, projectId: app },
        { id: unlisted, projectId: trash, deletedAt: now }, { id: outside, projectId: foreign },
      ].map((row, index) => ({
        ...row, versionCode: index + 1, versionName: "test", changelog: "Stats",
        createdById: row.id === outside ? other : owner,
      })) });
      await prisma.betaListing.createMany({ data: [listed, unlisted].map(releaseId => ({
        releaseId, mode: releaseId === listed ? "PUBLIC" as const : "UNLISTED" as const,
        category: "TOOLS" as const, review: "APPROVED" as const, name: "Stats", publisherName: "Test",
        testingFocus: "Counting", mediaIds: [], closedAt: releaseId === unlisted ? now : null,
      })) });
      const wide = randomUUID(), single = randomUUID();
      await prisma.inviteLink.createMany({ data: [wide, single].map(id => ({
        id, projectId: app, releaseId: id === single ? privateId : null, label: "Stats",
        createdById: owner, tokenHash: randomUUID(),
      })) });
      await prisma.inviteClaim.createMany({ data: [
        { inviteLinkId: wide, userId: overlap, grantedAt: now },
        { inviteLinkId: single, userId: overlap, grantedAt: now },
        { inviteLinkId: wide, userId: linkOnly, grantedAt: now },
        { inviteLinkId: single, userId: pending },
        { inviteLinkId: single, userId: revoked, grantedAt: now, revokedAt: now },
      ] });
      const before = (await getBuilderDashboard(owner)).stats;
      expect(before).toMatchObject({
        uniqueTesters: 2, claims: 5, grantedPlaces: 3, occupiedPlaces: 4, pendingClaims: 1, revokedClaims: 1,
      });

      await prisma.betaEnrollment.createMany({ data: [
        { releaseId: listed, userId: overlap, source: "OPEN" },
        { releaseId: listed, userId: openOnly, source: "OPEN" },
        { releaseId: unlisted, userId: openOnly, source: "OPEN" },
        { releaseId: unlisted, userId: historic, source: "OPEN" },
        { releaseId: privateId, userId: overlap, source: "RETEST" },
        { releaseId: privateId, userId: retestOnly, source: "RETEST" },
        { releaseId: outside, userId: outsider, source: "RETEST" },
      ] });
      expect((await getBuilderDashboard(owner)).stats).toEqual({ ...before, uniqueTesters: 5 });
      expect((await getBuilderDashboard(other)).stats).toMatchObject({ uniqueTesters: 1, claims: 0, occupiedPlaces: 0 });

      const closedBuild = await getReleaseForOwner(app, privateId, owner);
      const openBuild = await getReleaseForOwner(app, listed, owner);
      if (!closedBuild || !openBuild) throw new Error("Expected both owner builds");
      expect(closedBuild.analytics).toMatchObject({ claims: 5, grantedPlaces: 3, occupiedPlaces: 4 });
      expect(await getReleaseTesterCount(closedBuild)).toBe(3);
      expect(openBuild.analytics).toMatchObject({ claims: 0, grantedPlaces: 0, occupiedPlaces: 0 });
      expect(await getReleaseTesterCount(openBuild)).toBe(2);
    } finally {
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
  });
});
