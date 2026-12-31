import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TrashRef } from "@/src/features/projects/trash";

describe.skipIf(process.env.RUN_INTEGRATION_TESTS !== "true")("Builder trash snapshots", () => {
  const run = randomUUID();
  let ownerId: string;
  let db: (typeof import("@/src/lib/db"))["prisma"];
  let trash: typeof import("@/src/features/projects/trash");

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || !url.pathname.includes("test")) {
      throw new Error("Trash checks require a local test database");
    }
    db = (await import("@/src/lib/db")).prisma;
    trash = await import("@/src/features/projects/trash");
    const user = await db.user.create({ data: {
      name: "Trash test", email: run + "@example.test", builderProfile: { create: { usedStorageBytes: 1200n } },
    } });
    ownerId = user.id;
  });
  afterAll(async () => {
    if (!ownerId) return;
    await db.storageDeletionTask.deleteMany({ where: { storageKey: { startsWith: run + "/" } } });
    await db.auditLog.deleteMany({ where: { actorUserId: ownerId } });
    await db.user.delete({ where: { id: ownerId } });
  });
  async function setup() {
    const slug = "sample-" + randomUUID();
    return db.appProject.create({ data: {
      ownerId, slug, name: "Example",
      releases: { create: [1, 2].map(n => ({
        createdById: ownerId, versionCode: n, versionName: String(n), changelog: "",
        buildAsset: { create: {
          storageKey: run + "/" + slug + n, bucket: "test", originalFileName: "test.apk",
          contentType: "application/vnd.android.package-archive", fileSizeBytes: 100n, sha256Checksum: "f".repeat(64),
        } },
      })) },
    }, include: { releases: true } });
  }
  async function ref(kind: TrashRef["kind"], id: string): Promise<TrashRef> {
    const row = kind === "project" ? await db.appProject.findUniqueOrThrow({ where: { id } })
      : await db.release.findUniqueOrThrow({ where: { id } });
    return { kind, id, deletedAt: row.deletedAt!.toISOString() };
  }
  it("preserves an independent deletion, its original deadline and task through project restore", async () => {
    const p = await setup();
    const [a, b] = p.releases;
    await trash.moveToTrash(ownerId, p.id, a.id);
    const earlier = await db.release.findUniqueOrThrow({ where: { id: a.id } });
    await trash.moveToTrash(ownerId, p.id, undefined, p.name);
    await trash.changeTrash(ownerId, [await ref("project", p.id)], "restore");
    expect(await db.release.findUnique({ where: { id: a.id } })).toEqual(earlier);
    expect(await db.release.findUnique({ where: { id: b.id } })).toMatchObject({ deletedAt: null });
    expect(await db.storageDeletionTask.findMany({ where: { resourceId: { in: [a.id, b.id] } } }))
      .toMatchObject([{ resourceId: a.id, scheduledFor: earlier.purgeAfter }]);
  });
  it("checks ownership, deletion generation and the exact batch; keeps quota until cleanup", async () => {
    const p = await setup();
    const q = await setup();
    await trash.moveToTrash(ownerId, p.id, undefined, p.name);
    const project = await ref("project", p.id);
    const [a, b] = q.releases;
    await trash.moveToTrash(ownerId, q.id, a.id);
    const build = await ref("release", a.id);
    await trash.moveToTrash(ownerId, q.id, b.id);
    await expect(trash.changeTrash("wrong-owner", [project], "purge")).rejects.toThrow(trash.TrashChanged);
    await expect(trash.changeTrash(ownerId, [project, { ...build, deletedAt: new Date(0).toISOString() }], "purge"))
      .rejects.toThrow(trash.TrashChanged);
    await trash.changeTrash(ownerId, [project, build], "purge");
    const now = new Date();
    expect(await db.storageDeletionTask.count({
      where: { resourceId: { in: [...p.releases, a, b].map(r => r.id) }, scheduledFor: { lte: now } },
    })).toBe(3);
    expect((await db.builderProfile.findUniqueOrThrow({ where: { userId: ownerId } })).usedStorageBytes).toBe(1200n);
    await expect(trash.changeTrash(ownerId, [project], "restore")).rejects.toThrow(trash.TrashChanged);
    await expect(trash.changeTrash(ownerId, [build], "restore")).rejects.toThrow(trash.TrashChanged);
    await trash.changeTrash(ownerId, [await ref("release", b.id)], "restore");
  });
  it("commits either restore or purge but never both when tabs race", async () => {
    const p = await setup();
    await trash.moveToTrash(ownerId, p.id, undefined, p.name);
    const project = await ref("project", p.id);
    const results = await Promise.allSettled([
      trash.changeTrash(ownerId, [project], "restore"), trash.changeTrash(ownerId, [project], "purge"),
    ]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(await db.storageDeletionTask.count({ where: { resourceId: { in: p.releases.map(r => r.id) } } }))
      .toBe(results[0].status === "fulfilled" ? 0 : 2);
  });
});
