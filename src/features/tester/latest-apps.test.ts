import { describe, expect, it } from "vitest";
import { latestApps } from "./latest-apps";

describe("latestApps", () => {
  const allowed = { canViewMetadata: true, canDownload: true };
  const locked = { canViewMetadata: true, canDownload: false };
  const newest = { projectId: "a", id: "new", decision: allowed };
  const other = { projectId: "b", id: "other", decision: allowed };
  const old = { ...newest, id: "old" };

  it("keeps the first accessible release for each project in newest-first order", () => {
    expect(latestApps([newest, other, old])).toEqual([newest, other]);
  });
  it("prefers the newest downloadable build without changing project order or access", () => {
    const blocked = { ...newest, decision: locked };
    const selected = latestApps([blocked, other, old, { ...old, id: "oldest" }]);
    expect(selected).toEqual([old, other]);
    expect(selected[0]).toBe(old);
    expect(blocked.decision.canDownload).toBe(false);
  });
  it("keeps the newest visible requirements if no build is downloadable", () => {
    const blocked = { ...newest, decision: locked };
    expect(latestApps([blocked, { ...old, decision: locked }])).toEqual([blocked]);
  });
  it("never selects a hidden build even with an inconsistent download flag", () => {
    const hidden = { ...newest, decision: { ...allowed, canViewMetadata: false } };
    expect(latestApps([hidden, old])).toEqual([old]);
    expect(latestApps([hidden])).toEqual([]);
  });
  it("handles an empty library", () => expect(latestApps([])).toEqual([]));
});
