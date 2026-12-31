import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadCapacity, activeUploadFilter } from "@/src/lib/upload-capacity";
import { createUploadSessionSchema, releaseDraftInputSchema } from "@/src/lib/validation";
import { publishReleaseInputSchema } from "./publish-input";
import {
  apkError, appendTestTask, audienceFromPolicy, checkNotes, copyPolicy, initialLink,
  initialDistribution, linkFromInvitation, localExpiry, needsConfirmation, policyFor, prepareBetaPublication,
  preparePublication, selectPreset, type Distribution,
} from "./release-wizard";
import { createPublication, publishDraft, ReplaceApkError, VersionCodeConflict } from "./upload-publication";
import { previousRelease, readInvitationDraft } from "./publication-context";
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

describe("open beta distribution", () => {
  const settings: Distribution = {
    ...initialDistribution("  Studio One "), mode: "PUBLIC", category: "GAMES", testingFocus: " Try multiplayer ",
    link: { scope: "release", limit: "7", expiry: "2099-10-25T01:30:45.123Z" },
  };
  const input = prepareBetaPublication("Notes", settings);
  const draftFields = { projectId, versionCode: 1, versionName: "1" };
  const beta = { mode: "PUBLIC", category: "GAMES", publisherName: "Studio One", testingFocus: "Try multiplayer" } as const;

  it("requires a category for a new public listing, even after visiting Unlisted", () => {
    const fresh = { ...initialDistribution("Studio"), testingFocus: "Try maps" };
    const props = { previous, counts, groups, audience: null, link: initialLink,
      onAudience: vi.fn(), onLink: vi.fn(), onDistribution: vi.fn() };
    const unlisted = { ...fresh, mode: "UNLISTED" as const };
    const publicBeta = { ...fresh, mode: "PUBLIC" as const };
    expect(prepareBetaPublication("Notes", unlisted).invitation.beta?.category).toBe("OTHER");
    expect(() => prepareBetaPublication("Notes", publicBeta)).toThrow(/category/);
    const render = (distribution: Distribution) => renderToStaticMarkup(createElement(ReleaseAudience, { ...props, distribution }));
    expect(render(unlisted)).toMatch(/<option[^>]*selected=""[^>]*>Other</);
    expect(render(publicBeta)).toMatch(/<option[^>]*selected=""[^>]*>Choose a category</);
    const saved = prepareBetaPublication("Notes", { ...publicBeta, category: "OTHER" });
    expect(render(initialDistribution(null, saved))).toMatch(/<option[^>]*selected=""[^>]*>Other</);
  });

  it.each(["PUBLIC", "UNLISTED"] as const)("round-trips %s with all three audiences and requires fresh consent", mode => {
    for (const audience of ["android", "wallet", "seeker"] as const) {
      const prepared = prepareBetaPublication("Notes", { ...settings, mode, audience });
      expect(prepared.accessPolicy).toEqual({
        requireInviteAcceptance: false, requireSolanaMobile: false, testerGroupId: null, walletAllowlist: [],
        allowPreviousReleases: false, requireLinkedWallet: audience !== "android", requireVerifiedSeeker: audience === "seeker",
      });
      expect(prepared.invitation).toEqual({
        scope: "release", maxUses: 7, expiresAt: settings.link.expiry, beta: { ...beta, mode },
      });
      expect(needsConfirmation(null, prepared)).toBe(true);
      expect(needsConfirmation({ version: "1", policy: prepared.accessPolicy }, prepared)).toBe(true);
      const draft = releaseDraftInputSchema.parse({ ...draftFields, ...prepared });
      const saved = readInvitationDraft({ ...draft.invitation, testerGroupId: null, confirmAudienceBroadening: true });
      expect(saved).toEqual({ testerGroupId: null, invitation: prepared.invitation });
      const resumed = initialDistribution("Different name", { policy: draft.accessPolicy, invitation: saved?.invitation });
      expect(prepareBetaPublication("Notes", resumed)).toEqual(prepared);
      expect(publishReleaseInputSchema.parse(prepared)).toEqual(prepared);
    }
  });

  it("keeps open beta fields and private link settings separate", () => {
    expect(initialDistribution(null, { policy: previous.policy, invitation: { scope: "project", maxUses: 8, expiresAt: null } }))
      .toMatchObject({ mode: "PRIVATE", publisherName: "", audience: "android", link: initialLink });
    expect(prepareBetaPublication("Notes", { ...settings, link: initialLink }).invitation)
      .toEqual({ scope: "release", maxUses: null, expiresAt: null, beta });
    for (const invalid of [{ publisherName: " X " }, { publisherName: "x".repeat(65) }, { testingFocus: " " },
      { testingFocus: "x".repeat(501) }, { link: { ...initialLink, limit: "10001" } }, { link: { ...initialLink, expiry: "2001-01-01" } }]) {
      expect(() => prepareBetaPublication("Notes", { ...settings, ...invalid })).toThrow();
    }
  });

  it("trims public fields at the bounds and leaves expired drafts editable, not ready to publish", () => {
    const expiresAt = "2001-01-01T10:00:00.000Z";
    for (const [publisherName, testingFocus] of [["AB", "X"], ["a".repeat(64), "b".repeat(500)]]) {
      const invitation = { ...input.invitation, expiresAt,
        beta: { ...beta, publisherName: ` ${publisherName} `, testingFocus: ` ${testingFocus} ` } };
      const expected = { ...beta, publisherName, testingFocus };
      expect(publishReleaseInputSchema.parse({ ...input, invitation }).invitation.beta).toEqual(expected);
      expect(releaseDraftInputSchema.parse({ ...draftFields, ...input, invitation }).invitation?.beta).toEqual(expected);
      const saved = readInvitationDraft({ ...invitation, testerGroupId: null });
      const resumed = initialDistribution(null, { invitation: saved?.invitation, policy: input.accessPolicy });
      expect(resumed.link.expiry).toBe(expiresAt);
      expect(() => prepareBetaPublication("Notes", resumed)).toThrow("future");
    }
  });

  it("rejects mixed policies, invalid metadata and unprotected private access on both endpoints", () => {
    const invalidPolicies = [{ requireInviteAcceptance: true }, { testerGroupId: "qa" }, { walletAllowlist: [wallet] },
      { requireSolanaMobile: true }, { allowPreviousReleases: true }];
    const invalidDetails = [{ mode: "PRIVATE" }, { category: "NEWS" }, { publisherName: " A " }, { publisherName: "a".repeat(65) },
      { testingFocus: " " }, { testingFocus: "a".repeat(501) }];
    for (const patch of [
      ...invalidPolicies.map(change => ({ accessPolicy: { ...input.accessPolicy, ...change } })),
      ...invalidDetails.map(change => ({ invitation: { beta: { ...beta, ...change } } })),
      ...["project", "existing"].map(scope => ({ invitation: { scope, beta } })),
      { invitation: { beta, maxUses: 0 } }, { invitation: { beta, expiresAt: "invalid" } }, { invitation: {} },
    ]) {
      const invalid = { ...input, ...patch };
      expect(publishReleaseInputSchema.safeParse(invalid).success).toBe(false);
      expect(releaseDraftInputSchema.safeParse({ ...draftFields, ...invalid }).success).toBe(false);
    }
    expect(readInvitationDraft({ ...input.invitation, testerGroupId: "qa" })).toBeNull();
    expect(readInvitationDraft({ ...input.invitation, testerGroupId: null, beta: {} })).toBeNull();
  });

  it("does not offer an open listing's policy for reuse", async () => {
    const findFirst = vi.fn().mockResolvedValue({
      versionName: "1", betaListing: { id: "listing" }, accessPolicy: { ...input.accessPolicy, walletEntries: [] },
    });
    const db = { release: { findFirst } } as unknown as Parameters<typeof previousRelease>[0];
    expect(await previousRelease(db, projectId)).toEqual({ version: "1", policy: null });
    expect(findFirst.mock.calls[0][0].select.betaListing).toBeTruthy();
  });

  it("only restores the beta preview when explicitly enabled", () => {
    const form = {
      projectId, projectName: "App", projectSlug: "app", packageName: null, previous: null, groups, counts,
      draft: { id: "draft", notes: "Notes", policy: input.accessPolicy, invitation: input.invitation, version: "3" },
    };
    const hidden = renderToStaticMarkup(createElement(ReleaseUploadForm, form));
    expect(hidden).toContain("Accepted invitation");
    expect(hidden).not.toContain("Studio One");
    expect(hidden).not.toContain("7 places");
    const enabled = renderToStaticMarkup(createElement(ReleaseUploadForm, { ...form, openBetasEnabled: true }));
    expect(enabled).toContain("Studio One");
    expect(enabled).toContain("Try multiplayer");
    expect(enabled).toContain("7 places");
    expect(enabled).toContain("2099-10-25 01:30:45.123 UTC");
    expect(enabled).toContain("No invitation needed");
    expect(enabled).not.toContain("Tester dashboard");
  });

  it("defaults to Private and hides all private controls in both open modes", () => {
    const props = { previous, counts, groups, audience: audienceFromPolicy(previous.policy), link: initialLink,
      onAudience: vi.fn(), onLink: vi.fn(), onDistribution: vi.fn() };
    expect(renderToStaticMarkup(createElement(ReleaseAudience, props))).not.toContain('name="distribution"');
    const initial = renderToStaticMarkup(createElement(ReleaseAudience, { ...props, distribution: initialDistribution() }));
    expect(initial).toContain("Reuse last audience");
    expect(initial).toContain('name="inviteScope"');
    expect(initial).toMatch(/<input[^>]*checked=""[^>]*value="PRIVATE"/);
    for (const mode of ["PUBLIC", "UNLISTED"] as const) {
      const html = renderToStaticMarkup(createElement(ReleaseAudience, { ...props, distribution: { ...settings, mode } }));
      expect(html).toContain(mode === "PUBLIC" ? "verified APK signer" : "Anyone with the link");
      for (const label of ["Android", "Solana wallet", "Seeker Genesis Token", "Testing focus", "inviteMaxUses", "inviteExpiresAt"]) {
        expect(html).toContain(label);
      }
      for (const control of ["inviteScope", "testerGroupId", "walletAllowlist", "requireSolanaMobile", "Reuse last audience"]) {
        expect(html).not.toContain(control);
      }
    }
  });
});

describe("confirmed publication", () => {
  afterEach(() => vi.unstubAllGlobals());
  function stubUpload() {
    const send = vi.fn();
    vi.stubGlobal("XMLHttpRequest", class {
      upload = {};
      status = 200;
      open = vi.fn();
      setRequestHeader = vi.fn();
      onload = vi.fn();
      send(file: File) { send(file); this.onload(); }
    });
    return send;
  }
  it.each([
    [422, "INVALID_APK"], [422, "INVALID_APK_MANIFEST"], [422, "UNSIGNED_APK"],
    [409, "ANDROID_PACKAGE_MISMATCH"], [400, "UPLOAD_SIZE_MISMATCH"],
  ] as const)("requires a new file after %s %s without publishing the rejected APK", async (status, code) => {
    const send = stubUpload();
    const post = vi.fn()
      .mockResolvedValueOnce(Response.json({ sessionId: "bad", uploadUrl: "/put" }))
      .mockResolvedValueOnce(Response.json({ code, error: "Choose a signed APK." }, { status }))
      .mockResolvedValueOnce(Response.json({ sessionId: "good", uploadUrl: "/put" }))
      .mockResolvedValueOnce(Response.json({ releaseId: "draft" }))
      .mockResolvedValueOnce(Response.json({ redirectTo: "/published" }));
    vi.stubGlobal("fetch", post);
    const input = preparePublication("Test login", audienceFromPolicy(previous.policy),
      { scope: "project", limit: "2", expiry: "2099-01-01T14:00" }, groups);
    const attempt = createPublication(projectId, new File(["bad"], "bad.apk"), input);
    const rejected = attempt.run(vi.fn());
    await expect(rejected).rejects.toBeInstanceOf(ReplaceApkError);
    await expect(rejected).rejects.toThrow("Choose a signed APK.");
    expect(attempt.sessionId).toBeNull();
    expect(attempt.releaseId).toBeNull();
    expect(await attempt.run(vi.fn())).toBeUndefined();
    expect(post).toHaveBeenCalledTimes(2);
    const replacement = new File(["good"], "replacement.apk");
    expect(await createPublication(projectId, replacement, input).run(vi.fn())).toBe("/published");
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(replacement);
    expect(JSON.parse(post.mock.calls[2][1].body).draft).toEqual(JSON.parse(post.mock.calls[0][1].body).draft);
    expect(post.mock.calls[3][0]).toBe("/api/uploads/releases/good/finalize");
  });
  it("keeps the validation checkpoint across a lost lease and distinguishes both version conflicts", async () => {
    const send = stubUpload();
    const post = vi.fn().mockResolvedValueOnce(Response.json({ sessionId: "session", uploadUrl: "/put" }));
    for (const code of ["UPLOAD_LEASE_LOST", "VERSION_CODE_IN_TRASH", "VERSION_CODE_IN_USE"]) {
      post.mockResolvedValueOnce(Response.json({ code, error: code }, { status: 409 }));
    }
    vi.stubGlobal("fetch", post);
    const attempt = createPublication(projectId, new File(["apk"], "build.apk"),
      preparePublication("Notes", audienceFromPolicy(), initialLink, []));
    await expect(attempt.run(vi.fn())).rejects.toThrow("UPLOAD_LEASE_LOST");
    for (const inTrash of [true, false]) {
      const conflict = attempt.run(vi.fn());
      await expect(conflict).rejects.toBeInstanceOf(VersionCodeConflict);
      await expect(conflict).rejects.toMatchObject({ inTrash });
      expect(attempt.sessionId).toBe("session");
    }
    expect(send).toHaveBeenCalledOnce();
  });
  it("passes the same unlisted beta to upload and publish, with consent only for publication", async () => {
    const input = {
      ...prepareBetaPublication("Notes", { ...initialDistribution("Studio"), mode: "UNLISTED", testingFocus: "Test swaps", category: "DEFI" }),
      confirmAudienceBroadening: true,
    };
    const post = vi.fn()
      .mockResolvedValueOnce(Response.json({ sessionId: "session", uploadUrl: "/put" }))
      .mockResolvedValueOnce(Response.json({ releaseId: "draft" }))
      .mockResolvedValueOnce(Response.json({ redirectTo: "/published" }));
    vi.stubGlobal("fetch", post);
    stubUpload();
    const attempt = createPublication(projectId, new File(["apk"], "test.apk"), input);
    expect(await attempt.run(vi.fn())).toBe("/published");
    const upload = JSON.parse(post.mock.calls[0][1].body);
    expect(upload.draft).not.toHaveProperty("confirmAudienceBroadening");
    expect(createUploadSessionSchema.parse(upload).draft).toMatchObject({ invitation: input.invitation, accessPolicy: input.accessPolicy });
    expect(publishReleaseInputSchema.parse(JSON.parse(post.mock.calls[2][1].body))).toEqual(input);
  });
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
    const send = stubUpload();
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
