import { runInNewContext } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { feedbackPath, gameEntry, gameLink, gameSnippet } from "./game-links";
import { getAuthReturnTo } from "@/src/lib/auth-navigation";
import { LiveVisibility } from "./live-visibility";
import { StoreInvitations } from "./store-invitations";
import { VisibilityConfirmation, VisibilityOptions } from "./visibility-options";
import type { StoreSummary } from "./summaries";

const env = vi.hoisted(() => ({ NEXT_PUBLIC_APP_URL: "" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/src/lib/env", () => ({ getClientEnv: () => env }));
beforeEach(() => { env.NEXT_PUBLIC_APP_URL = "https://hub.example.test/"; });

const liveId = "e3f133f4-4f4e-4d05-bd7f-231f65399564";
const unlistedId = "651aa90c-3a99-49aa-860c-83e27edb612c";
const url = "https://hub.example.test/live/" + liveId;
const invite = { id: "internal-invite", label: "QA phone", expiresAt: "2030-01-08T10:12:34.000Z", claimedAt: null };

function render(overrides: Partial<StoreSummary> = {}, allowPublic = true) {
  return renderToStaticMarkup(createElement(LiveVisibility, { allowPublic, link: {
    liveId, isPublic: true, status: "ACTIVE", reason: null, projectId: "internal-project",
    stale: false, listingName: null,
    revision: "internal-revision", packageName: "com.example.game", version: "internal-version", ...overrides,
  } }));
}

describe("In-game entry", () => {
  it("preserves only editable hints through the sign-in round trip", () => {
    const entry = gameEntry({ version: " 1.2.0+build 5 ", type: "IDEA", user: "private", returnTo: "https://example.test/" });
    const path = feedbackPath(liveId, entry);
    expect(path).toBe("/live/" + liveId + "?version=1.2.0%2Bbuild+5&type=IDEA");
    expect(getAuthReturnTo({ returnTo: path })).toBe(path);
    expect(gameEntry(Object.fromEntries(new URL(path, url).searchParams))).toEqual(entry);
  });

  it("ignores duplicate, invalid or unrelated fields without changing the feedback target", () => {
    for (const version of ["", "1\n2", "1\u202e2", "x".repeat(81), "https://x.test", "<img>", ["1", "2"]]) {
      expect(gameEntry({ version, type: "constructor", title: "Test" })).toBeUndefined();
    }
    expect(gameEntry({ type: ["BUG", "GENERAL"], version: "1.0" })).toEqual({ version: "1.0" });
    expect(gameEntry({ type: "GENERAL", version: "not/valid" })).toEqual({ type: "GENERAL" });
    expect(feedbackPath(liveId, gameEntry({}))).toBe("/live/" + liveId);
  });
});

describe("Import visibility", () => {
  it.each([true, false])("offers private and unlisted independently of Explore (allowed: %s)", allowPublic => {
    const html = renderToStaticMarkup(createElement(VisibilityOptions, {
      value: "PRIVATE", allowPublic, disabled: false, onChange: vi.fn(),
    }));
    const radios = html.match(/<input[^>]*>/g) ?? [];
    expect(radios).toHaveLength(allowPublic ? 3 : 2);
    expect(radios.filter(input => input.includes("checked"))).toEqual([expect.stringContaining('aria-label="Private"')]);
    expect(html).toContain('aria-label="Unlisted"');
    expect(html.includes('aria-label="Public in Explore"')).toBe(allowPublic);
    expect(html).toContain("Only invited testers");
    expect(html).toContain("Anyone with the link");
  });
});

describe("Publisher feedback links", () => {
  it.each([
    ["PRIVATE", "PUBLIC", "Confirm public", "access granted by accepted invitations will be revoked"],
    ["PUBLIC", "UNLISTED", "Confirm unlisted", "restores the same link"],
    ["UNLISTED", "PRIVATE", "Confirm private", "Choosing Unlisted again creates a new link"],
    ["UNLISTED", "rotate", "Confirm rotation", "current link will stop working immediately"],
  ] as const)("warns before changing %s to %s", (current, target, label, consequence) => {
    const html = renderToStaticMarkup(createElement(VisibilityConfirmation, {
      current, target, pending: false, onCancel: vi.fn(), onConfirm: vi.fn(),
    }));
    expect(html).toContain(label);
    expect(html).toContain(consequence);
    expect(html).toContain("Cancel");
  });

  it("keeps Unlisted available and allows withdrawing a listing when Explore is disabled", () => {
    const html = render({ isPublic: false }, false);
    expect(html).not.toContain("Make public");
    expect(html).toContain("Make unlisted");
    expect(render({}, false)).toContain("Make unlisted");
    expect(render({}, false)).toContain("Make private");
  });

  it("shares only the active unlisted link without a game snippet or invitations", () => {
    env.NEXT_PUBLIC_APP_URL = "https://hub.example.test/builder?secret=private#section";
    const html = render({ isPublic: false, unlistedId, invites: [invite] });
    expect(html).toContain('href="https://hub.example.test/live/' + unlistedId + '"');
    expect(html).toContain('href="/live/' + unlistedId + '"');
    expect(html).not.toContain(liveId);
    expect(html).not.toMatch(/secret=|#section|Add to your game|Copy snippet|Copy permanent link|QA phone|Create invitation|Make unlisted/);
    expect(html.indexOf("Copy feedback link")).toBeLessThan(html.indexOf("Rotate link"));
    for (const text of ["Unlisted feedback page", "Hidden from Explore", "Rotate link", "Copy feedback link",
      "Open conversations", "Make public", "Make private"]) expect(html).toContain(text);
    expect(render({ isPublic: false, unlistedId }, false)).not.toContain("Make public");
  });

  it("keeps loopback links clickable and rejects non-local HTTP sharing", () => {
    env.NEXT_PUBLIC_APP_URL = "http://127.0.0.1:3100/settings";
    expect(render({ isPublic: false, unlistedId })).toContain('href="http://127.0.0.1:3100/live/' + unlistedId + '"');
    expect(render()).toContain("https://127.0.0.1:3100/live/" + liveId);
    expect(render()).toContain("Local preview only");
    env.NEXT_PUBLIC_APP_URL = "http://hub.example.test/";
    expect(render({ isPublic: false, unlistedId })).not.toContain("Copy feedback link");
    expect(render()).not.toMatch(/Copy permanent link|Add to your game/);
    expect(render({ isPublic: false })).not.toContain("Create invitation");
  });

  it("uses only the HTTPS origin and stable live UUID, not release or session information", () => {
    expect(gameLink("https://hub.example.test/builder?token=private#fragment", liveId)).toEqual({ url, local: false });
    expect(render()).toEqual(render({ version: "next-release", revision: "next-revision" }));
    expect(render()).not.toMatch(/internal-|com\.example\.game/);
  });

  it("shows a local HTTPS preview but rejects unsafe or invalid input", () => {
    expect(gameLink("http://127.0.0.1:3100", liveId)).toEqual({
      url: "https://127.0.0.1:3100/live/" + liveId, local: true,
    });
    for (const origin of ["http://hub.example.test", "https://user:pass@hub.example.test",
      "https://$name.example.test", "javascript:alert(1)", "invalid"]) {
      expect(gameLink(origin, liveId)).toBeNull();
    }
    expect(gameLink(url, liveId + '?type=BUG"')).toBeNull();
    expect(render({ liveId: "invalid" })).not.toContain("Add to your game");
  });

  it("preserves public actions, relative navigation and a collapsed general-purpose snippet", () => {
    const html = render();
    expect(html).toContain('href="/live/' + liveId + '"');
    expect(html).toContain(url);
    for (const label of ["Make private", "Copy permanent link", "Open conversations", "Add to your game",
      "Platform", "Unity C#", "Android Kotlin", "Web", "Feedback type", "Copy snippet"]) {
      expect(html).toContain(label);
    }
    expect(html.indexOf("Copy permanent link")).toBeLessThan(html.indexOf("Open conversations"));
    expect(html.match(/Copy permanent link/g)).toHaveLength(1);
    expect(html.match(/Open conversations/g)).toHaveLength(1);
    expect(html.indexOf("Open conversations")).toBeLessThan(html.indexOf("Make private"));
    expect(html.indexOf("Make private")).toBeLessThan(html.indexOf("Add to your game"));
    expect(html).toMatch(/<summary[^>]*>.*Add to your game.*Settings or the pause menu.*<\/summary>/);
    expect(html).toContain("Open URL action");
    expect(html).not.toMatch(/<details[^>]*\sopen[=>\s]/);
    expect(html).not.toMatch(/role="status">Copy (permanent link|snippet)/);
    expect(html).toContain("type=GENERAL");
    expect(html).not.toContain("type=BUG");
    expect(html).toContain("never submits feedback");
    expect(html).toContain("Each tester sees only their own conversation");
    expect(html).toContain("No SDK or APK required");
  });

  it("keeps invitations exclusive to active private pages, separate from public sharing", () => {
    const invites = [invite, { ...invite, id: "internal-accepted", label: "Second tester", claimedAt: "2030-01-02T00:00:00Z" }];
    const html = render({ isPublic: false, invites });
    expect(html).toContain("Make public");
    expect(html).toContain("Open conversations");
    expect(html).toContain("Existing conversations stay available and private");
    expect(html).toContain("never grants access to a beta APK");
    expect(html).toContain("Create invitation");
    expect(html.indexOf("Open conversations")).toBeLessThan(html.indexOf("Make public"));
    expect(html.indexOf("Make public")).toBeLessThan(html.indexOf("Create invitation"));
    expect(html).toMatch(/<input[^>]*required[^>]*maxlength="60"/i);
    expect(html).toContain("QA phone");
    expect(html).toContain("2030-01-08 10:12 UTC");
    expect(html).toContain("Accepted · Active");
    expect(html.match(/>Revoke</g)).toHaveLength(2);
    expect(html).not.toContain(url);
    expect(html).not.toMatch(/internal-|Copy (feedback|permanent) link|Add to your game|Copy snippet|\/live\/invite\//);
    expect(render({ invites })).not.toContain("QA phone");
    expect(render({ isPublic: false, status: "PENDING", invites })).not.toContain("QA phone");
  });

  it("shows a one-time invitation alongside refreshed metadata, never reconstructs it from the list", () => {
    const panel = (token: string) => renderToStaticMarkup(createElement(StoreInvitations, {
      origin: "http://localhost:3000", token, invites: [invite], disabled: false,
      onCreate: vi.fn(), onDismiss: vi.fn(), onRevoke: vi.fn(),
    }));
    const html = panel("one-time_token");
    expect(html).toContain("http://localhost:3000/live/invite/one-time_token");
    expect(html).toContain("Copy invitation link");
    expect(html).toContain("Done");
    expect(html).toContain("QA phone");
    expect(html).not.toContain("Create invitation");
    expect(panel("")).not.toMatch(/one-time_token|\/live\/invite\/|Copy invitation link/);
  });
});

describe("In-game feedback snippets", () => {
  it.each(["GENERAL", "BUG", "IDEA", "INSTALLATION"] as const)("encodes runtime versions and selects %s", type => {
    const unity = gameSnippet(url, "unity", type);
    expect(unity).toContain(url);
    expect(unity).toContain("UnityEngine.Application.version");
    expect(unity).toContain("version.Length > 80");
    expect(unity).toContain("System.Uri.EscapeDataString(version)");
    expect(unity).toContain('Application.OpenURL(page + query + "type=' + type + '")');

    const kotlin = gameSnippet(url, "android", type);
    expect(kotlin).toContain(url);
    expect(kotlin).toContain(".versionName");
    expect(kotlin).toContain("version.length <= 80");
    expect(kotlin).toContain('appendQueryParameter("version", version)');
    expect(kotlin).toContain('appendQueryParameter("type", "' + type + '")');
    expect(kotlin).toContain("Intent.ACTION_VIEW");
    expect(kotlin).toContain("ActivityNotFoundException");

    const open = vi.fn();
    const version = "1.2 + b\u00eata&another=value#1";
    runInNewContext(gameSnippet(url, "web", type) + "\nopenFeedback(version)", { URL, window: { open }, version });
    expect(open).toHaveBeenCalledExactlyOnceWith(
      url + "?version=1.2+%2B+b%C3%AAta%26another%3Dvalue%231&type=" + type, "_blank", "noopener,noreferrer",
    );
  });

  it("defaults to General and omits absent, blank and oversized Web versions", () => {
    const open = vi.fn();
    const openFeedback = runInNewContext(gameSnippet(url, "web") + "\nopenFeedback", { URL, window: { open } });
    for (const version of [undefined, "  ", "x".repeat(81)]) {
      openFeedback(version);
      expect(open).toHaveBeenLastCalledWith(url + "?type=GENERAL", "_blank", "noopener,noreferrer");
    }
    openFeedback("x".repeat(80));
    expect(open.mock.lastCall?.[0]).toBe(url + "?version=" + "x".repeat(80) + "&type=GENERAL");
  });
});
