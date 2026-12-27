import type { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  head: vi.fn(), query: vi.fn(), shortlist: vi.fn(), transaction: vi.fn(), listing: vi.fn(), task: vi.fn(),
  media: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn() }, profile: { updateMany: vi.fn() },
}));
vi.mock("@/src/lib/db", () => ({ prisma: { $queryRaw: mocks.shortlist, $transaction: mocks.transaction } }));
vi.mock("@/src/lib/storage/s3", () => ({ headObject: mocks.head }));
vi.mock("@/src/lib/storage/project-media", () => ({ uploadNormalizedMedia: vi.fn() }));
import { assertMediaDeletionAllowed, assertMediaObjectAbsent, queueExpiredProjectMedia, settleMediaDeletion } from "@/src/lib/storage/cleanup-media";

const task = { resourceId: "m", resourceType: "ProjectMedia", storageKey: "key" };
const now = new Date();
const db = {
  $queryRaw: mocks.query, projectMedia: mocks.media, builderProfile: mocks.profile,
  betaListing: { findFirst: mocks.listing }, storageDeletionTask: { upsert: mocks.task },
} as unknown as Prisma.TransactionClient;
beforeEach(() => {
  vi.resetAllMocks();
  mocks.profile.updateMany.mockResolvedValue({ count: 1 });
  mocks.transaction.mockImplementation(action => action(db));
});

describe("retained media cleanup", () => {
  const row = { id: "m", projectId: "p", status: "RETAINED", storageKey: "key", readyAt: now, project: { deletedAt: null } };
  beforeEach(() => {
    mocks.shortlist.mockResolvedValue([{ id: "m", projectId: "p" }]);
    mocks.media.findUnique.mockResolvedValue(row);
  });
  it("rechecks under locks and skips an image pinned since the shortlist was read", async () => {
    mocks.listing.mockResolvedValue({ id: "another-listing" });
    expect(await queueExpiredProjectMedia(now, Date.now() + 5000)).toBe(0);
    expect(mocks.query).toHaveBeenCalledTimes(2);
    expect(mocks.query).toHaveBeenCalledBefore(mocks.listing);
    expect(mocks.media.update).not.toHaveBeenCalled();
    expect(mocks.task).not.toHaveBeenCalled();
  });
  it.each([false, true])("queues once unpinned or at project purge (purging: %s) without refunding bytes", async (purging) => {
    if (purging) {
      mocks.media.findUnique.mockResolvedValue({ ...row, project: { deletedAt: new Date(0), purgeAfter: now } });
      mocks.listing.mockResolvedValue({ id: "still-referenced" });
    }
    expect(await queueExpiredProjectMedia(now, Date.now() + 5000)).toBe(1);
    expect(mocks.media.update).toHaveBeenCalledWith({ where: { id: "m" }, data: { status: "DELETING", deletedAt: expect.any(Date) } });
    expect(mocks.task).toHaveBeenCalledWith(expect.objectContaining({ create: { ...task, scheduledFor: now } }));
    expect(mocks.profile.updateMany).not.toHaveBeenCalled();
    expect(mocks.media.delete).not.toHaveBeenCalled();
  });
});

describe("media physical deletion and accounting fences", () => {
  it("refuses visible, in-flight, missing or mismatched resources before S3", async () => {
    for (const row of [null, { storageKey: "other", status: "DELETING" }, { storageKey: "key", status: "READY" }, { storageKey: "key", status: "RETAINED" }, { storageKey: "key", status: "PENDING", expiresAt: now }]) {
      mocks.media.findUnique.mockResolvedValue(row);
      await expect(assertMediaDeletionAllowed(db, task, now)).rejects.toThrow();
    }
    expect(mocks.head).not.toHaveBeenCalled(); expect(mocks.profile.updateMany).not.toHaveBeenCalled();
  });
  it("atomically fences an expired pending row, and refuses a lost writer race", async () => {
    mocks.media.findUnique.mockResolvedValue({ id: "m", storageKey: "key", status: "PENDING", expiresAt: new Date(0) });
    mocks.media.updateMany.mockResolvedValueOnce({ count: 1 });
    await assertMediaDeletionAllowed(db, task, now);
    expect(mocks.media.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "m", status: "PENDING", expiresAt: new Date(0) }, data: { status: "DELETING", deletedAt: now } }));
    mocks.media.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(assertMediaDeletionAllowed(db, task, now)).rejects.toThrow("state changed");
  });
  it("accepts only confirmed 404, not success, 403 or transport ambiguity", async () => {
    mocks.head.mockResolvedValueOnce({ ContentLength: 1 });
    await expect(assertMediaObjectAbsent("key")).rejects.toThrow("still present");
    mocks.head.mockRejectedValueOnce({ $metadata: { httpStatusCode: 403 } });
    await expect(assertMediaObjectAbsent("key")).rejects.toEqual({ $metadata: { httpStatusCode: 403 } });
    mocks.head.mockRejectedValueOnce(new Error("offline"));
    await expect(assertMediaObjectAbsent("key")).rejects.toThrow("offline");
    mocks.head.mockRejectedValueOnce({ $metadata: { httpStatusCode: 404 } });
    await expect(assertMediaObjectAbsent("key")).resolves.toBeUndefined();
    expect(mocks.profile.updateMany).not.toHaveBeenCalled();
  });
  it.each([true, false])("settles only the exact %s committed/reserved bytes once", async (ready) => {
    mocks.media.findUnique.mockResolvedValueOnce({ id: "m", storageKey: "key", status: "DELETING", readyAt: ready ? now : null, fileSizeBytes: 123n, project: { ownerId: "owner" } });
    await settleMediaDeletion(db, task);
    const field = ready ? "usedStorageBytes" : "reservedStorageBytes";
    expect(mocks.profile.updateMany).toHaveBeenCalledWith({ where: { userId: "owner", [field]: { gte: 123n } }, data: { [field]: { decrement: 123n } } });
    mocks.media.findUnique.mockResolvedValueOnce(null);
    await settleMediaDeletion(db, task);
    expect(mocks.profile.updateMany).toHaveBeenCalledOnce(); expect(mocks.media.delete).toHaveBeenCalledOnce();
  });
  it("retains the durable row when accounting fails so the surrounding completion can roll back", async () => {
    mocks.media.findUnique.mockResolvedValue({ id: "m", storageKey: "key", status: "DELETING", readyAt: now, fileSizeBytes: 123n, project: { ownerId: "owner" } });
    mocks.profile.updateMany.mockResolvedValue({ count: 0 });
    await expect(settleMediaDeletion(db, task)).rejects.toThrow("accounting mismatch");
    expect(mocks.media.delete).not.toHaveBeenCalled();
  });
});
