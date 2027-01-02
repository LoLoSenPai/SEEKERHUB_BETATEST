import { describe, expect, it } from "vitest";
import { destinations, requestedProject, type TargetProject } from "./destinations";

const app = { name: "Puzzle", description: null, appMint: "mint", packageName: "example.puzzle" };
const blank: TargetProject = {
  id: "blank", name: app.name, slug: "blank", trashed: false, suspended: false, androidPackageName: null, storeLink: null,
};
const matched = { ...blank, id: "beta", slug: "my-beta", androidPackageName: app.packageName };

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

describe("Project-specific Store import", () => {
  it("resolves only the exact owned slug and leaves ordinary and Dapport imports untargeted", () => {
    const owned = [blank, matched];
    expect(requestedProject({}, owned)).toBeUndefined();
    expect(requestedProject({ appMint: app.appMint, packageName: app.packageName }, owned)).toBeUndefined();
    expect(requestedProject({ project: matched.slug }, owned)).toBe(matched);
    expect(requestedProject({ project: matched.id }, owned)).toBeNull();
    expect(requestedProject({ project: matched.slug }, [blank])).toBeNull();
  });

  it.each([
    { project: "" }, { project: [blank.slug, matched.slug] },
    { project: blank.slug, packageName: app.packageName }, { project: blank.slug, appMint: app.appMint },
    { project: blank.slug, appMint: app.appMint, packageName: app.packageName },
  ])("rejects ambiguous targets rather than dropping the restriction: %j", query => {
    expect(requestedProject(query, [blank, matched])).toBeNull();
  });

  it.each([true, false])("pins a project without an APK even with other empty projects (full: %s)", full => {
    const other = { ...blank, id: "other", slug: "other" };
    const result = destinations([other, blank], app, full, blank.id);
    expect(result.choices).toEqual([blank]);
    expect(result.canCreate).toBe(false);
    expect(result.issue).toBeUndefined();
  });

  it("keeps only the requested project when multiple betas have the same package", () => {
    const other = { ...matched, id: "other", slug: "other" };
    const result = destinations([other, matched], app, true, matched.id);
    expect(result.choices).toEqual([matched]);
    expect(result.canCreate).toBe(false);
  });

  it("does not override a Store link for the same package on a different mint", () => {
    const linked = { ...blank, storeLink: { ...app, appMint: "other", status: "ACTIVE" } };
    const result = destinations([linked, matched], app, false, matched.id);
    expect(result).toMatchObject({ choices: [], canCreate: false, linked: undefined });
    expect(result.issue).toContain("another project");
  });

  it.each([
    { trashed: true }, { suspended: true }, { androidPackageName: "other.app" },
    ...["ACTIVE", "PENDING", "REVOKED"].map(status => ({ storeLink: { ...app, status } })),
  ])("blocks an incompatible project with a reason and no fallback: %j", override => {
    const result = destinations([{ ...matched, ...override }, blank], app, false, matched.id);
    expect(result).toMatchObject({ choices: [], canCreate: false, linked: undefined });
    expect(result.issue).toBeTruthy();
  });

  it("does not create or switch if the target disappears", () => {
    const result = destinations([blank], app, false, matched.id);
    expect(result).toMatchObject({ choices: [], canCreate: false, linked: undefined });
    expect(result.issue).toBeTruthy();
  });

  it.each([
    matched, { ...matched, trashed: true },
    { ...matched, androidPackageName: null, storeLink: { ...app, status: "PENDING" } },
    { ...matched, androidPackageName: null, storeLink: { ...app, packageName: "other.app", status: "ACTIVE" } },
  ])("does not redirect a blank project to an existing package or mint: %j", other => {
    const result = destinations([blank, other], app, false, blank.id);
    expect(result).toMatchObject({ choices: [], canCreate: false, linked: undefined });
    expect(result.issue).toContain("another project");
  });
});
