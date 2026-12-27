import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findMany: vi.fn(), sign: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/src/lib/db", () => ({ prisma: { projectMedia: { findMany: mocks.findMany } } }));
vi.mock("@/src/lib/storage/project-media", () => ({ createSignedMediaUrl: mocks.sign }));
import { getLibraryIcons, getProjectMedia } from "./queries";

describe("authorized caller media DTO", () => {
  it("only grants retained artwork to the approved public snapshot, not an unlisted build or the private library", async () => {
    mocks.findMany.mockResolvedValue([]);
    const snapshot = { mediaIds: ["old"], mode: "UNLISTED" as const, review: "APPROVED" as const, withdrawnAt: null };
    await getProjectMedia("p", snapshot);
    expect(mocks.findMany.mock.lastCall?.[0].where).toMatchObject({ status: "READY", id: { in: ["old"] } });
    await getLibraryIcons([{ projectId: "p", betaListing: snapshot }]);
    expect(mocks.findMany.mock.lastCall?.[0].where).toMatchObject({ status: "READY", kind: "ICON" });
    const live = { ...snapshot, mode: "PUBLIC" as const };
    await getProjectMedia("p", live);
    expect(mocks.findMany.mock.lastCall?.[0].where).toMatchObject({ status: { in: ["READY", "RETAINED"] }, id: { in: ["old"] } });
    await getLibraryIcons([{ projectId: "p", betaListing: live }, { projectId: "private" }]);
    expect(mocks.findMany.mock.lastCall?.[0].where.OR).toEqual([
      { status: "READY" }, { status: "RETAINED", OR: [{ projectId: "p", id: { in: ["old"] } }] },
    ]);
  });
  it("filters deleted projects and unfinished media, serializes only the contract", async () => {
    mocks.findMany.mockResolvedValue([{ id: "m", kind: "ICON", storageKey: "private-key", width: 512, height: 512, position: 0 }]);
    mocks.sign.mockResolvedValue("https://storage.example/signed-inline.webp");
    const items = await getProjectMedia("p");
    expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { projectId: "p", status: "READY", deletedAt: null, project: { deletedAt: null } }, take: 7 }));
    expect(items).toEqual([{ id: "m", kind: "ICON", width: 512, height: 512, position: 0, url: "https://storage.example/signed-inline.webp" }]);
    expect(JSON.stringify(items)).not.toContain("private-key");
  });
});
