import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadCapacity, activeUploadFilter } from "@/src/lib/upload-capacity";
import { createUploadSessionSchema } from "@/src/lib/validation";
import { publishReleaseInputSchema } from "./publish-input";
import {
  apkError, appendTestTask, audienceFromPolicy, checkNotes, copyPolicy, initialLink,
  linkFromInvitation, localExpiry, needsConfirmation, policyFor, preparePublication, selectPreset,
} from "./release-wizard";
import { createPublication, publishDraft } from "./upload-publication";
import { readInvitationDraft } from "./publication-context";
import { ReleaseAudience } from "./release-audience";
import { ReleaseUploadForm } from "./release-upload-form";
import { ReleasePreview } from "./release-preview";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("./actions", () => ({ updateReleasePolicyAction: vi.fn() }));

const limits = { maxApkBytes: 120, freeBytes: 101, effectiveBytes: 50, retained: 2, active: 1, maxStoredReleases: 4 };
const projectId = "cl00000000000000000000000";
const wallet = "11111111111111111111111111111111";
const groups = [{ id: "qa", name: "QA" }];
const counts = { total: 3, byGroup: { qa: 1 } };
const previous = {
  version: "2.0",
  policy: copyPolicy({
    requireInviteAcceptance: true, testerGroupId: "qa", requireLinkedWallet: true,
    requireVerifiedSeeker: true, requireSolanaMobile: true, allowPreviousReleases: false,
    walletEntries: [{ address: wallet }],
  }),
};

describe("pre-upload checks", () => {
  it("uses the smaller of the per-build limit and half unreserved storage, rounded down", () => {
    const profile = { maxApkBytes: 120n, usedStorageBytes: 10n, reservedStorageBytes: 12n, maxStorageBytes: 123n };
    expect(uploadCapacity(profile)).toEqual({ freeBytes: 101n, effectiveBytes: 50n });
    expect(uploadCapacity({ ...profile, maxStorageBytes: 800n }).effectiveBytes).toBe(120n);
    expect(uploadCapacity({ ...profile, maxStorageBytes: 8n }).effectiveBytes).toBe(0n);
    const now = new Date();
    expect(activeUploadFilter("builder", now)).toEqual({
      userId: "builder", completedAt: null, reservationReleasedAt: null, expiresAt: { gt: now },
    });
  });

  it("blocks full retention, empty, non-APK and over-limit files", () => {
    const file = { name: "app.APK", size: 50 };
    expect(apkError(file, limits)).toBe("");
    expect(apkError(file, { ...limits, active: 2 })).toContain("slots");
    expect(apkError({ ...file, size: 51 }, limits)).toContain("50 bytes");
    expect(apkError({ ...file, size: 0 }, limits)).toContain("non-empty");
    expect(apkError({ ...file, name: "app.apk.zip" }, limits)).toContain("non-empty");
  });

  it("renders a local file picker and capacity, with no initial upload or submit action", () => {
    const html = renderToStaticMarkup(createElement(ReleaseUploadForm, {
      projectId, projectName: "App", projectSlug: "app", packageName: null, previous, groups, limits, counts,
    }));
    expect(html).toContain("50 B");
    expect(html).toContain("3 / 4");
    expect(html).toContain("7-day retention");
    expect(html).toContain("Choose a signed Android APK");
    expect(html).not.toContain('type="submit"');
    expect(html).not.toContain("Upload and publish");
  });

  it("appends a Markdown task on its own line and preserves filled tasks", () => {
    expect(appendTestTask("")).toBe("- [ ] ");
    expect(appendTestTask("Try this\n")).toBe("Try this\n- [ ] ");
    expect(checkNotes(appendTestTask("Try this") + "Sign in")).toBe("Try this\n- [ ] Sign in");
    for (const invalid of ["  ", "- [ ] ", "x".repeat(8001)]) expect(() => checkNotes(invalid)).toThrow();
  });

  it("previews checklist lines without interactive tester state", () => {
    const html = renderToStaticMarkup(createElement(ReleasePreview, {
      projectName: "App", file: null, notes: "Try this\n- [ ] Sign in", groups, policy: previous.policy,
      link: initialLink, review: false,
    }));
    expect(html).toContain("Try this");
    expect(html).toContain("Sign in");
    expect(html).not.toContain("- [ ]");
    expect(html).not.toContain("<input");
  });
});

describe("audience review", () => {
  const reused = audienceFromPolicy(previous.policy);
  it("restores the saved policy, places and precise instant without a file or upload quota", () => {
    const invitation = { scope: "project" as const, maxUses: 7, expiresAt: "2099-10-25T01:30:45.123Z" };
    const saved = readInvitationDraft({ ...invitation, testerGroupId: "qa", confirmAudienceBroadening: true });
    expect(saved).toEqual({ invitation, testerGroupId: "qa" });
    const link = linkFromInvitation(saved?.invitation);
    expect(localExpiry(link.expiry)).not.toContain("Z");
    const resumed = preparePublication("Testing", reused, link, groups);
    expect(resumed).toEqual({ changelog: "Testing", accessPolicy: previous.policy, invitation });
    expect(needsConfirmation(previous, resumed)).toBe(true);
    const html = renderToStaticMarkup(createElement(ReleaseUploadForm, {
      projectId, projectName: "App", projectSlug: "app", packageName: null, previous, groups, counts,
      draft: { id: "draft", notes: "Testing", policy: previous.policy, invitation, version: "3" },
    }));
    expect(html).toContain("Testing");
    expect(html).toContain("What should testers try in v3?");
    expect(html).toContain("7 places");
    expect(html).toContain("Group: QA");
    expect(html).not.toContain('type="file"');
  });
  it("keeps an expired date editable, rejects it for new publication and supports legacy drafts", () => {
    const saved = readInvitationDraft({ scope: "release", testerGroupId: null, maxUses: 4, expiresAt: "2001-01-01T10:00:00.000Z" });
    const link = linkFromInvitation(saved?.invitation);
    expect(() => preparePublication("Notes", reused, link, groups)).toThrow("future");
    expect(preparePublication("Notes", reused, { ...link, expiry: "" }, groups).invitation.maxUses).toBe(4);
    expect(readInvitationDraft(null)).toBeNull();
    expect(readInvitationDraft({ scope: "existing", maxUses: 4, expiresAt: null, testerGroupId: null })).toBeNull();
    expect(linkFromInvitation()).toEqual(initialLink);
  });
  it.each([["qa", "1 existing app-wide tester in the selected group"], ["other", "0 existing app-wide testers"], ["", "3 existing app-wide testers"]])(
    "shows matching existing testers for group '%s', even without a previous version", (groupId, label) => {
      const link = linkFromInvitation({ scope: "existing", maxUses: null, expiresAt: null });
      const html = renderToStaticMarkup(createElement(ReleaseAudience, {
        previous: null, counts, groups: [...groups, { id: "other", name: "Other" }],
        audience: { ...reused, groupId }, link, onAudience: vi.fn(), onLink: vi.fn(),
      }));
      expect(html).toContain("Use app-wide access without creating a link");
      expect(html).toContain(label);
      expect(html).not.toContain("inviteMaxUses");
      expect(html).not.toContain("inviteExpiresAt");
    });
  it("ignores hidden link fields when using app-wide grants", () => {
    const input = preparePublication("Test", reused, { scope: "existing", limit: "-1", expiry: "invalid" }, groups);
    expect(input.invitation).toEqual({ scope: "existing", maxUses: null, expiresAt: null });
    expect(needsConfirmation(previous, input)).toBe(false);
  });
  it("reuses every rule, not claims or link settings", () => {
    expect(policyFor(reused)).toEqual(previous.policy);
    const result = preparePublication("Test", reused, initialLink, groups);
    expect(result.invitation).toEqual({ scope: "release", maxUses: null, expiresAt: null });
    expect(needsConfirmation(previous, result)).toBe(false);
    expect(needsConfirmation(previous, preparePublication("Test", selectPreset(reused, "invite"), initialLink, groups))).toBe(true);
    expect(needsConfirmation(null, preparePublication("Test", reused, { ...initialLink, scope: "project" }, groups))).toBe(true);
    expect(needsConfirmation(previous, preparePublication("Test", { ...reused, allowPrevious: true }, initialLink, groups))).toBe(true);
  });

  it("validates preset requirements, wallet addresses, seats and expiry before reserving", () => {
    const initial = audienceFromPolicy();
    for (const invalid of [selectPreset(initial, "group"), selectPreset(initial, "wallet"),
      { ...initial, requireInvite: false }, { ...initial, allowlist: "not-a-wallet" }, reused]) {
      expect(() => preparePublication("Test", invalid, initialLink, [])).toThrow();
    }
    for (const invalid of [{ limit: "0" }, { limit: "10001" }, { limit: "1.5" }, { expiry: "2000-01-01" }]) {
      expect(() => preparePublication("Test", initial, { ...initialLink, ...invalid }, [])).toThrow();
    }
    const result = preparePublication("Test", selectPreset(reused, "wallet"), { scope: "project", limit: "4", expiry: "invalid" }, []);
    expect(result.accessPolicy).toMatchObject({ requireInviteAcceptance: false, requireLinkedWallet: true, walletAllowlist: [wallet] });
    expect(result.invitation).toEqual({ scope: "release", maxUses: null, expiresAt: null });
  });
});

describe("confirmed publication", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("publishes a reopened draft directly with both explicit confirmations", async () => {
    const post = vi.fn().mockResolvedValue(Response.json({ redirectTo: "/published" }));
    vi.stubGlobal("fetch", post);
    const input = {
      ...preparePublication("Notes", audienceFromPolicy(), { ...initialLink, scope: "existing" }, []),
      confirmEmptyAudience: true, confirmAudienceBroadening: true,
    };
    expect(await publishDraft("saved", input)).toBe("/published");
    expect(post).toHaveBeenCalledExactlyOnceWith("/api/releases/saved/publish", expect.objectContaining({ body: JSON.stringify(input) }));
    expect(publishReleaseInputSchema.parse(input)).toEqual(input);
    expect(publishReleaseInputSchema.safeParse({ ...input, confirmEmptyAudience: "true" }).success).toBe(false);
  });
  it("locks duplicates and retries validation, not upload, after a failed or malformed finalize response", async () => {
    const send = vi.fn();
    vi.stubGlobal("XMLHttpRequest", class {
      upload = {};
      status = 200;
      open = vi.fn();
      setRequestHeader = vi.fn();
      onload = vi.fn();
      send(file: File) { send(file); this.onload(); }
    });
    const post = vi.fn()
      .mockResolvedValueOnce(Response.json({ sessionId: "session", uploadUrl: "/put" }))
      .mockResolvedValueOnce(Response.json({ error: "Try validation again" }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ releaseId: 123 }))
      .mockResolvedValueOnce(Response.json({ releaseId: "draft" }))
      .mockRejectedValueOnce(new Error("Lost response"))
      .mockResolvedValueOnce(Response.json({ redirectTo: "/published" }));
    vi.stubGlobal("fetch", post);
    const file = new File(["apk"], "test.apk");
    const input = preparePublication("- [ ] Sign in", audienceFromPolicy(previous.policy),
      { scope: "project", limit: "2", expiry: "2099-01-01T14:00" }, groups);
    const attempt = createPublication(projectId, file, input);
    expect(post).not.toHaveBeenCalled();
    const first = attempt.run(vi.fn());
    expect(await attempt.run(vi.fn())).toBeUndefined();
    await expect(first).rejects.toThrow("Try validation again");
    expect(attempt.sessionId).toBe("session");
    await expect(attempt.run(vi.fn())).rejects.toThrow("APK validation could not finish");
    expect(attempt.releaseId).toBeNull();
    await expect(attempt.run(vi.fn())).rejects.toThrow("Lost response");
    expect(attempt.releaseId).toBe("draft");
    expect(await attempt.run(vi.fn())).toBe("/published");
    expect(await attempt.run(vi.fn())).toBeUndefined();
    expect(send).toHaveBeenCalledExactlyOnceWith(file);
    expect(post.mock.calls.map(([path]) => path)).toEqual([
      "/api/uploads/releases", ...Array(3).fill("/api/uploads/releases/session/finalize"),
      "/api/releases/draft/publish", "/api/releases/draft/publish",
    ]);
    const { draft } = createUploadSessionSchema.parse(JSON.parse(post.mock.calls[0][1].body));
    expect(draft).toMatchObject({ accessPolicy: input.accessPolicy, changelog: input.changelog, invitation: input.invitation });
    for (const [, request] of post.mock.calls.slice(4)) {
      expect(publishReleaseInputSchema.parse(JSON.parse(request.body))).toEqual(input);
    }
  });
});
