import { describe, expect, it } from "vitest";
import { projectNavigation } from "./project-navigation";

const base = "/builder/apps/notes";

describe("project navigation", () => {
  it.each([
    [base, "builds"],
    [base + "/releases/old", "builds"],
    [base + "/releases/new", "builds"],
    [base + "/invites", "invites"],
    [base + "/groups", "groups"],
    ["/builder/feedback", "feedback"],
    [base + "/profile", "profile"],
  ])("retains the build and identifies the active tab at %s", (path, active) => {
    const { current, tabs } = projectNavigation("notes", path, "old");
    expect(current).toBe(active);
    expect(tabs.map(tab => tab.href)).toEqual([
      base + "/releases/old", base + "/invites?releaseId=old", base + "/groups?releaseId=old",
      "/builder/feedback?app=notes&release=old", base + "/profile?releaseId=old",
    ]);
  });

  it("does not invent a release or old page anchor on a new app", () => {
    expect(projectNavigation("notes", base).tabs.map(tab => tab.href)).toEqual([
      base, base + "/invites", base + "/groups", "/builder/feedback?app=notes", base + "/profile",
    ]);
  });

  it("keeps Store-only navigation focused until the first build", () => {
    const store = projectNavigation("notes", base, undefined, true);
    expect(store.current).toBe("store");
    expect(store.tabs.map(tab => tab.href)).toEqual([base, base + "/profile"]);
    expect(projectNavigation("notes", base + "/profile", undefined, true).current).toBe("profile");
    const upload = projectNavigation("notes", base + "/releases/new", undefined, true);
    expect(upload.tabs.find(tab => tab.id === upload.current)?.href).toBe(base + "/releases/new");
    const path = base + "/releases/first";
    expect(projectNavigation("notes", path, "first", true)).toEqual(projectNavigation("notes", path, "first"));
  });

  it("keeps an untrusted build query value in a single path or query parameter", () => {
    for (const { href } of projectNavigation("notes", base, "x/y&app=other#settings").tabs) {
      expect(href).toContain("x%2Fy%26app%3Dother%23settings");
    }
  });
});
