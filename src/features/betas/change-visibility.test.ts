import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChangeVisibility, prepareVisibilityChange } from "./change-visibility";

const release = { current: "UNLISTED", revision: "v3", enrolled: 6, restricted: false } as const;
const details = { publisherName: " Studio ", category: "GAMES", testingFocus: " Controls " } as const;
const draft = { mode: "PUBLIC", details, limit: "", expiry: "", consent: true } as const;

describe("ChangeVisibility", () => {
  it("initially renders only the trigger, not a second set of listing fields", () => {
    const html = renderToStaticMarkup(createElement(ChangeVisibility, {
      ...release, ...details, releaseId: "release", versionName: "1.2.3", maxSeats: null, closesAt: null,
      requiresWallet: false, requiresSgt: false, needsSigner: true, projectSlug: "trail",
    }));
    expect(html).toContain("Change visibility</button>");
    expect(html).toContain('aria-description="Build 1.2.3"');
    expect(html).not.toContain("<form");
  });

  it("withdraws a listing without resending details, stale limits or expired dates", () => {
    expect(prepareVisibilityChange({ ...release, restricted: true }, {
      ...draft, mode: "PRIVATE", limit: "1", expiry: "2001-01-01T12:00", details: { ...details, testingFocus: "" },
    })).toEqual({ mode: "PRIVATE", revision: "v3", consent: true });
  });

  it.each(["PUBLIC", "UNLISTED"] as const)("blocks %s for a restricted release", mode => {
    expect(() => prepareVisibilityChange({ ...release, current: "PRIVATE", restricted: true }, { ...draft, mode }))
      .toThrow(/private group or wallet allowlist/);
  });

  it("requires a different mode and explicit consent, including for withdrawal", () => {
    expect(() => prepareVisibilityChange(release, { ...draft, mode: release.current })).toThrow(/different/);
    expect(() => prepareVisibilityChange(release, { ...draft, consent: false })).toThrow(/Confirm/);
    expect(() => prepareVisibilityChange(release, { ...draft, mode: "PRIVATE", consent: false })).toThrow(/Confirm/);
  });

  it("sends trimmed listing fields and explicit nulls for unlimited enrollment", () => {
    expect(prepareVisibilityChange(release, draft)).toEqual({
      mode: "PUBLIC", revision: "v3", consent: true, maxSeats: null, closesAt: null,
      details: { publisherName: "Studio", category: "GAMES", testingFocus: "Controls" },
    });
  });

  it("only falls back to Other for Unlisted and preserves a saved Other category", () => {
    const blank = { ...draft, details: { ...details, category: "" as const } };
    const fromPrivate = { ...release, current: "PRIVATE" as const };
    expect(() => prepareVisibilityChange(fromPrivate, blank)).toThrow(/category/);
    expect(prepareVisibilityChange(fromPrivate, { ...blank, mode: "UNLISTED" }))
      .toMatchObject({ details: { category: "OTHER" } });
    expect(prepareVisibilityChange(release, { ...draft, details: { ...details, category: "OTHER" } }))
      .toMatchObject({ details: { category: "OTHER" } });
  });

  it("allows exactly the enrolled count and converts a local deadline to ISO", () => {
    const expiry = "2099-06-02T14:30";
    expect(prepareVisibilityChange({ ...release, current: "PRIVATE" }, {
      ...draft, mode: "UNLISTED", limit: "6", expiry,
    })).toMatchObject({ mode: "UNLISTED", maxSeats: 6, closesAt: new Date(expiry).toISOString() });
  });

  it.each(["5", "6.5", "1e2", "10001"])("rejects a seat limit of %s", limit => {
    expect(() => prepareVisibilityChange(release, { ...draft, limit })).toThrow(/places/);
  });

  it.each(["2001-01-01T12:00", "invalid"])("rejects deadline %s", expiry => {
    expect(() => prepareVisibilityChange(release, { ...draft, expiry })).toThrow(/future/);
  });

  it("rejects blank listing data", () => {
    expect(() => prepareVisibilityChange(release, { ...draft, details: { ...details, publisherName: " A " } })).toThrow(/publisher/);
    expect(() => prepareVisibilityChange(release, { ...draft, details: { ...details, testingFocus: " " } })).toThrow(/test/);
  });
});
