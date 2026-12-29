import { expect, it, vi } from "vitest";
import { snapshotMedia } from "./queries";

const mocks = vi.hoisted(() => ({ findMany: vi.fn(), sign: vi.fn() }));
vi.mock("@/src/lib/db", () => ({ prisma: { projectMedia: { findMany: mocks.findMany } } }));
vi.mock("@/src/lib/storage/project-media", () => ({ createSignedMediaUrl: mocks.sign }));

it("keeps unlisted and moderator previews private and never signs another project's media", async () => {
  mocks.findMany.mockResolvedValue([
    { projectId: "p", id: "own", storageKey: "own.webp", status: "READY" },
    { projectId: "other", id: "other", storageKey: "other.webp", status: "READY" },
  ]);
  const publicListing = { id: "b", release: { projectId: "p" }, mode: "PUBLIC" as const, review: "APPROVED" as const, mediaIds: ["own", "other"] };
  await snapshotMedia([publicListing], true);
  await snapshotMedia([{ ...publicListing, mode: "UNLISTED" }], true, "catalog");
  await snapshotMedia([{ ...publicListing, review: "PENDING" }], true, "catalog");
  await snapshotMedia([publicListing], false, "catalog");
  expect(mocks.sign.mock.calls).toEqual([
    ["own.webp", "private"], ["own.webp", "private"], ["own.webp", "private"], ["own.webp", "approved-public"],
  ]);
});
