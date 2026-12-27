import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublisherListing } from "@/src/features/betas/publisher-listing";
import { betaSharing, inviteStatus, releaseSharing } from "./share";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/src/lib/env", () => ({ getClientEnv: () => ({ NEXT_PUBLIC_APP_URL: "https://example.test/" }) }));
vi.mock("@/src/lib/invite", () => ({
  decryptInviteToken: (cipher: string) => {
    if (cipher === "broken") throw new Error("Old key");
    return "token";
  },
  buildInviteShareUrl: (token: string, url: string) => url + "invite/" + token,
}));

const now = new Date("2026-01-03T00:00:00Z");
const release = { id: "latest", projectId: "app", status: "PUBLISHED", deletedAt: null,
  accessPolicy: { testerGroupId: "group", requireInviteAcceptance: true } } as const;
const link = { id: "single", label: "QA", projectId: "app", releaseId: "latest", testerGroupId: "group", tokenCiphertext: "valid",
  maxUses: 2, _count: { inviteClaims: 1 }, revokedAt: null, expiresAt: null };
const wide = { ...link, id: "wide", releaseId: null };

describe("shareable links", () => {
  it.each([
    { releaseId: "previous" }, { projectId: "other" }, { testerGroupId: null }, { testerGroupId: "other" },
    { revokedAt: now }, { expiresAt: now }, { tokenCiphertext: "broken" }, { tokenCiphertext: null }, { maxUses: 1 },
  ])("excludes unavailable links: %o", changes => {
    expect(releaseSharing(release, [{ ...link, ...changes }], undefined, now).kind).toBe("needs-link");
  });

  it("prefers version scope and never silently replaces a selected link", () => {
    expect(releaseSharing(release, [wide, link])).toMatchObject({ kind: "invite", appWide: false, remaining: 1 });
    expect(releaseSharing(release, [wide, link], "wide")).toMatchObject({ kind: "invite", appWide: true });
    expect(releaseSharing(release, [wide, { ...link, maxUses: 1 }], "single").kind).toBe("needs-link");
  });

  it("does not promote archived builds, or ask allowlisted testers to claim another link", () => {
    const archived = { ...release, status: "ARCHIVED" } as const;
    expect(inviteStatus(link, [archived], now)).toBe("no matching build");
    expect(releaseSharing(archived, [link]).kind).toBe("unavailable");
    expect(releaseSharing({ ...release, accessPolicy: { ...release.accessPolicy, requireInviteAcceptance: false } }, [link]))
      .toEqual({ kind: "direct", url: "https://example.test/tester/releases/latest" });
  });
});

describe("publisher beta sharing", () => {
  const listing = { id: "listing", mode: "UNLISTED", review: "APPROVED", maxSeats: 2, closedAt: null, closesAt: null,
    withdrawnAt: null, privateGrantsUntil: null } as const;
  const project = { betaSuspendedAt: null, deletedAt: null, approvedSignerSha256: null, androidPackageName: "app.example" };
  const accessPolicy = { requireInviteAcceptance: false, testerGroupId: null, allowPreviousReleases: false, walletEntries: [] };
  const buildAsset = { validatedAt: now, signerSha256: null };
  const beta = { ...release, betaListing: listing, project, accessPolicy, buildAsset, _count: { enrollments: 1 } };
  const publicBeta = { ...beta, betaListing: { ...listing, mode: "PUBLIC" as const },
    buildAsset: { ...buildAsset, signerSha256: "a".repeat(64) } };

  beforeEach(() => { vi.stubEnv("PUBLIC_BETAS_ENABLED", "true"); });
  afterEach(() => { vi.unstubAllEnvs(); });

  function renderListing(mode: "PUBLIC" | "UNLISTED", review: "APPROVED" | "PENDING" | "REJECTED") {
    return renderToStaticMarkup(createElement(PublisherListing, { release: {
      ...publicBeta, project: { ...project, slug: "demo" },
      accessPolicy: { ...accessPolicy, requireVerifiedSeeker: false, requireLinkedWallet: false },
      betaListing: { ...listing, mode, review, name: "Demo", publisherName: "Example Studio", category: "TOOLS",
        testingFocus: "Check search", updatedAt: now, reviewNote: review === "REJECTED" ? "Replace the banner" : null },
    } }));
  }

  it("renders a simple link and enrollment control without a private invitation", () => {
    const html = renderListing("UNLISTED", "APPROVED");
    for (const text of ["Unlisted", "Example Studio", "Check search", "1 / 2 places filled", "Close enrollment",
      "https://example.test/beta/listing", "Copy beta link"]) expect(html).toContain(text);
    expect(html).not.toMatch(/Copy invite link|\/tester\/releases|Resubmit for review/);
  });

  it("withholds the public URL during review and requires consent before resubmission", () => {
    const pending = renderListing("PUBLIC", "PENDING");
    expect(pending).toContain("Pending admin review");
    expect(pending).not.toMatch(/\/beta\/listing|Resubmit for review|Close enrollment/);
    const rejected = renderListing("PUBLIC", "REJECTED");
    expect(rejected).not.toContain("/beta/listing");
    expect(rejected).toContain("Replace the banner");
    expect(rejected).toContain("Correct this listing");
    expect(rejected).toContain('name="testingFocus"');
    expect(pending).not.toContain('name="testingFocus"');
    expect(rejected).toContain('type="checkbox"');
    expect(rejected).toMatch(/<button[^>]*disabled[^>]*>Resubmit for review/);
  });

  it("never substitutes a tester URL or private campaign, even for an app-wide invitation", () => {
    expect(releaseSharing(beta, [link, wide], wide.id)).toEqual({ kind: "unavailable" });
    expect(releaseSharing({ ...release, betaListing: listing }, [link])).toEqual({ kind: "unavailable" });
    expect(inviteStatus(link, [beta], now)).toBe("no matching build");
    expect(inviteStatus(wide, [beta], now)).toBe("no matching build");
    expect(inviteStatus(wide, [beta, { ...release, id: "private" }], now)).toBe("active");
  });

  it("shares the listing ID, requiring a verified certificate for Public but not Unlisted", () => {
    for (const build of [beta, publicBeta]) {
      expect(betaSharing(build, now)).toMatchObject({ url: "https://example.test/beta/listing", action: "close" });
    }
    for (const signerSha256 of [null, "marker"]) {
      expect(betaSharing({ ...publicBeta, buildAsset: { ...buildAsset, signerSha256 } }, now)?.url).toBeNull();
    }
  });

  it("never shares full, manually closed or expired listings", () => {
    expect(betaSharing({ ...beta, _count: { enrollments: 2 } }, now)).toMatchObject({ status: "full", url: null });
    expect(betaSharing({ ...beta, betaListing: { ...listing, closedAt: now } }, now))
      .toMatchObject({ action: "reopen", url: null });
    expect(betaSharing({ ...beta, betaListing: { ...listing, closedAt: now, closesAt: now } }, now))
      .toMatchObject({ action: null, url: null });
  });

  it("allows resubmission only for a rejected Public listing", () => {
    for (const review of ["PENDING", "SUSPENDED", "REJECTED"] as const) {
      expect(betaSharing({ ...publicBeta, betaListing: { ...publicBeta.betaListing, review } }, now))
        .toMatchObject({ action: review === "REJECTED" ? "resubmit" : null, url: null });
      expect(betaSharing({ ...beta, betaListing: { ...listing, review } }, now))
        .toMatchObject({ action: null, url: null });
    }
  });

  it("blocks inactive builds, suspended apps and inconsistent access policies", () => {
    for (const changes of [
      { status: "ARCHIVED" as const }, { deletedAt: now }, { project: { ...project, betaSuspendedAt: now } },
      { buildAsset: null }, { buildAsset: { ...buildAsset, validatedAt: null } }, { accessPolicy: null },
      { accessPolicy: { ...accessPolicy, requireInviteAcceptance: true } }, { accessPolicy: { ...accessPolicy, walletEntries: [{}] } },
    ]) {
      expect(betaSharing({ ...beta, ...changes }, now)).toMatchObject({ action: null, url: null });
    }
  });

  it("disables beta sharing without disabling private releases", () => {
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "false");
    expect(betaSharing(beta, now)).toMatchObject({ action: null, url: null });
    expect(releaseSharing(release, [link]).kind).toBe("invite");
  });
});
