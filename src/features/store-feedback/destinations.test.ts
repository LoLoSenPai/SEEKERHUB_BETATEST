import { describe, expect, it } from "vitest";
import { destinations, type TargetProject } from "./destinations";

const app = { name: "Puzzle", description: null, appMint: "mint", packageName: "example.puzzle" };
const blank: TargetProject = {
  id: "blank", name: app.name, slug: "blank", trashed: false, suspended: false, androidPackageName: null, storeLink: null,
};
const matched = { ...blank, id: "beta", androidPackageName: app.packageName };

describe("Store import destination", () => {
  it("uses the package, not the app title, and works when quota is full", () => {
    const target = destinations([blank, matched], app, true);
    expect(target.choices).toEqual([matched]);
    expect(target.canCreate).toBe(false);
  });
  it("offers a blank workspace only when no package matches", () => {
    const target = destinations([blank, { ...matched, androidPackageName: "other.app" }], app, false);
    expect(target.choices).toEqual([blank]);
    expect(target.canCreate).toBe(true);
  });
  it.each([{ trashed: true }, { suspended: true }, { storeLink: { ...app, appMint: "other", status: "REVOKED" } }])(
    "does not bypass an unavailable existing project: %j", override => {
      const target = destinations([blank, { ...matched, ...override }], app, false);
      expect(target.canCreate).toBe(false);
      expect(target.choices).toEqual([]);
    });
  it("sends a publisher back to a pending project instead of inviting a second request", () => {
    const linked = { ...matched, storeLink: { ...app, status: "PENDING" } };
    expect(destinations([blank, linked], app, false).linked).toEqual(linked);
  });
});
