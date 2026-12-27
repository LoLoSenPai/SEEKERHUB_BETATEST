import { beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH } from "@/app/api/releases/[releaseId]/test-checks/route";

const mocks = vi.hoisted(() => ({
  session: vi.fn(), release: vi.fn(), createMany: vi.fn(), deleteMany: vi.fn(),
}));
vi.mock("@/src/lib/auth", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("@/src/features/projects/queries", () => ({ getTesterRelease: mocks.release }));
vi.mock("@/src/lib/db", () => ({
  prisma: { testCheck: { createMany: mocks.createMany, deleteMany: mocks.deleteMany } },
}));

const releaseId = "cl12345678901234567890123";
const progressKey = `seekerhub:tasks:guest:${releaseId}`;
const payload = { progressKey, tasks: [1, 5], checked: true };

function patch(body: unknown = payload) {
  return PATCH(new Request(`https://example.test/api/releases/${releaseId}/test-checks`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ releaseId }) });
}

function expectNoWrites() {
  expect(mocks.createMany).not.toHaveBeenCalled();
  expect(mocks.deleteMany).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "guest", isAnonymous: true } });
  mocks.release.mockResolvedValue({
    decision: { canViewMetadata: true, canSubmitFeedback: true },
    release: { changelog: "- [ ] Login\n- [ ]   \n* [ ] Logout" },
  });
});

describe("release test checks", () => {
  it("merges checks idempotently for the authenticated tester on this release", async () => {
    expect((await patch()).status).toBe(204);
    expect(mocks.release).toHaveBeenCalledWith(releaseId, "guest");
    expect(mocks.createMany).toHaveBeenCalledWith({
      data: [1, 5].map(task => ({ userId: "guest", releaseId, task })), skipDuplicates: true,
    });
    expect(mocks.deleteMany).not.toHaveBeenCalled();
  });

  it("removes only the requested checks, including on retry", async () => {
    expect((await patch({ ...payload, tasks: [5], checked: false })).status).toBe(204);
    expect(mocks.deleteMany).toHaveBeenCalledWith({
      where: { userId: "guest", releaseId, task: { in: [5] } },
    });
    expect(mocks.createMany).not.toHaveBeenCalled();
  });

  it("rejects missing sessions and stale tabs after an account switch", async () => {
    mocks.session.mockResolvedValueOnce(null).mockResolvedValueOnce({ user: { id: "other" } });
    expect((await patch()).status).toBe(401);
    expect((await patch()).status).toBe(409);
    expect(mocks.release).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it("requires more than metadata access for both operations", async () => {
    mocks.release.mockResolvedValueOnce(null).mockResolvedValueOnce({
      decision: { canViewMetadata: true, canSubmitFeedback: false },
    });
    expect((await patch()).status).toBe(403);
    expect((await patch({ ...payload, checked: false })).status).toBe(403);
    expectNoWrites();
  });

  it.each([
    { tasks: [] }, { tasks: [0] }, { tasks: [1, 2] }, { tasks: [3] }, { tasks: [7] },
    { tasks: [1.5] }, { tasks: ["1"] }, { checked: "false" }, { userId: "other" },
  ])("rejects invalid batches before writing: %j", async invalid => {
    expect((await patch({ ...payload, ...invalid })).status).toBe(400);
    expectNoWrites();
  });
});
