import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublisherListing } from "./publisher-listing";
import { prepareListingUpdate } from "./publisher-controls";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/src/lib/env", () => ({ getClientEnv: () => ({ NEXT_PUBLIC_APP_URL: "https://example.test/" }) }));
vi.mock("@/src/lib/invite", () => ({}));

type Props = ComponentProps<typeof PublisherListing>;
const now = new Date("2026-01-03T00:00:00Z");
const profile = { name: "Trail", description: "Offline maps", mediaIds: ["banner", "icon"] };
const listing = {
  ...profile, id: "listing", mode: "PUBLIC", review: "APPROVED", reviewNote: null, updatedAt: now,
  publisherName: "Map Studio", testingFocus: "Check search", category: "TOOLS",
  maxSeats: 2, closedAt: null, closesAt: null, withdrawnAt: null, privateGrantsUntil: null,
} satisfies NonNullable<Props["release"]["betaListing"]>;
const release: Props["release"] = {
  id: "release", status: "PUBLISHED", deletedAt: null, betaListing: listing,
  project: { slug: "demo", betaSuspendedAt: null, deletedAt: null, approvedSignerSha256: null, androidPackageName: "app.example" },
  accessPolicy: { requireInviteAcceptance: false, requireVerifiedSeeker: false, requireLinkedWallet: false,
    testerGroupId: null, allowPreviousReleases: false, walletEntries: [] },
  buildAsset: { validatedAt: now, signerSha256: "a".repeat(64) }, _count: { enrollments: 1 },
};

function render(overrides: Partial<NonNullable<Props["release"]["betaListing"]>> = {}, current = profile,
  build: Partial<Props["release"]> = {}) {
  return renderToStaticMarkup(createElement(PublisherListing, {
    release: { ...release, ...build, betaListing: { ...listing, ...overrides } }, profile: current,
  }));
}

describe("public listing updates", () => {
  beforeEach(() => { vi.stubEnv("PUBLIC_BETAS_ENABLED", "true"); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("uses only the listing timestamp and the three validated fields with fresh consent", () => {
    const updatedAt = now.toISOString();
    const details = { ...listing, publisherName: " Map Studio ", testingFocus: " Check search " };
    expect(() => prepareListingUpdate(updatedAt, false, details)).toThrow(/Confirm/);
    expect(() => prepareListingUpdate(updatedAt, true, { ...details, category: "" })).toThrow(/category/);
    expect(prepareListingUpdate(updatedAt, true, details)).toEqual({
      action: "resubmit", updatedAt, consent: true,
      details: { publisherName: "Map Studio", category: "TOOLS", testingFocus: "Check search" },
    });
  });

  it("offers updates before the first approval and flags profile differences and missing images", () => {
    const html = render({ review: "PENDING" }, { name: "New name", description: "New description", mediaIds: [] });
    expect(html).toContain("Edit public listing");
    expect(html).toContain("name, description, images");
    expect(html).toContain("No images in the app profile");
    expect(html).toContain("/builder/apps/demo/profile?releaseId=release");
    expect(html).not.toMatch(/Close enrollment|\/beta\/listing/);
  });

  it("opens corrections with the saved category and distinguishes requested changes from rejection", () => {
    const html = render({ review: "REJECTED", category: "OTHER", changesRequested: true, reviewNote: "Update screenshots" });
    expect(html).toContain("Changes requested");
    expect(html).toContain("Update screenshots");
    expect(html).toMatch(/<option[^>]*selected=""[^>]*>Other</);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Resubmit for review/);
  });

  it("allows edits after a hold is lifted without changing access, but not after initial review expires", () => {
    expect(render({ review: "REJECTED", reapprovalRequired: true })).toContain("Correct this listing");
    const closesAt = new Date("2000-01-01T00:00:00Z");
    expect(render({ review: "PENDING", closesAt })).not.toContain("Edit public listing");
    const approved = render({ closesAt });
    expect(approved).toContain("Edit public listing");
    expect(approved).not.toContain("Reopen enrollment");
  });

  it.each([
    ["PENDING", "Update pending review"], ["CHANGES_REQUESTED", "Changes requested for your update"],
    ["REJECTED", "Update rejected"],
  ] as const)("keeps approved content and enrollment controls for a %s update", (status, label) => {
    const revision = { ...listing, status, publisherName: "New publisher", name: "New name", reviewNote: "Review feedback" };
    const html = render({ revision }, { ...profile, name: revision.name, mediaIds: ["icon", "banner"] });
    for (const text of [label, "Review feedback", "Map Studio", "approved listing stays online",
      "/beta/listing", "Close enrollment", "Edit public listing"]) expect(html).toContain(text);
    expect(html).not.toMatch(/Profile changes|New publisher/);
    expect(render({ closedAt: now, revision })).toContain("Reopen enrollment");
  });

  it("does not expose the editor for unlisted, inactive or suspended builds", () => {
    for (const html of [render({ mode: "UNLISTED" }), render({ review: "SUSPENDED" }), render({ reapprovalRequired: true }),
      render({}, profile, { status: "ARCHIVED" }), render({}, profile, { project: { ...release.project, betaSuspendedAt: now } })]) {
      expect(html).not.toMatch(/Edit public listing|Correct this listing|\/profile\?releaseId/);
    }
  });
});
