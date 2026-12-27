import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AdminPage from "@/app/admin/page";
import BetaReviewPage from "@/app/admin/betas/page";
import { reviewPayload } from "./admin-controls";
import type { ReviewItem } from "./admin-queries";
import { AdminReviewCard } from "./admin-review-card";
import { activeBetaRelease, pendingReviews } from "./policy";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(), listings: vi.fn(), reports: vi.fn(), media: vi.fn(), count: vi.fn(),
}));
vi.mock("@/src/lib/db", () => ({
  prisma: {
    betaListing: { findMany: mocks.listings, count: mocks.count },
    appProject: { findMany: async () => [] },
    betaReport: { findMany: mocks.reports }, projectMedia: { findMany: mocks.media },
    builderProfile: { findMany: async () => [] }, storageDeletionTask: { findMany: async () => [] },
    auditLog: { findMany: async () => [] },
  },
}));
vi.mock("@/src/lib/session", () => ({ requireAdminSession: mocks.admin }));
vi.mock("@/src/features/admin/actions", () => ({}));
vi.mock("@/src/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({}), notFound: () => { throw new Error("not found"); },
}));
vi.mock("./enrollment", () => ({}));
vi.mock("@/src/lib/storage/project-media", () => ({ createSignedMediaUrl: (key: string) => "/signed/" + key }));

const date = new Date("2026-12-27T00:00:00.000Z");
const target = { id: "listing", reportId: "report", updatedAt: date.toISOString() };
function listing() {
  return {
    id: target.id, name: "Snapshot", publisherName: "Declared Studio", category: "TOOLS",
    review: "PENDING", mode: "PUBLIC", featured: false, updatedAt: date, mediaIds: [] as string[],
    description: "Submitted description", testingFocus: "Check navigation", maxSeats: 2, _count: { reports: 0 },
    release: {
      status: "PUBLISHED", projectId: "project", versionName: "1.0", versionCode: 1, deletedAt: null as Date | null,
      project: {
        name: "Snapshot", description: "Submitted description", media: [],
        androidPackageName: "test.app", betaSuspendedAt: null as Date | null,
        owner: { emailVerified: true, email: "publisher@example.test" },
      },
      accessPolicy: { requireVerifiedSeeker: true, _count: { walletEntries: 0 } },
      buildAsset: { signerSha256: "a".repeat(64), androidDebugCertificate: false, sha256Checksum: "b".repeat(64), fileSizeBytes: 500n, validatedAt: date },
      _count: { enrollments: 1 },
    },
  };
}
async function page(view = "pending", number = "1") {
  return renderToStaticMarkup(await BetaReviewPage({ searchParams: Promise.resolve({ view, page: number }) }));
}
function card(row: ReturnType<typeof listing>, options: Partial<Pick<ReviewItem, "media" | "active">> & {
  isUpdate?: boolean; profileChanged?: boolean;
} = {}) {
  return renderToStaticMarkup(AdminReviewCard({
    listing: row as unknown as ReviewItem["listing"], report: null, active: true, media: [], ...options,
  }));
}

beforeEach(() => {
  vi.stubEnv("PUBLIC_BETAS_ENABLED", "true");
  mocks.listings.mockResolvedValue([]);
  mocks.count.mockResolvedValue(3);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it("protects the page before reading data, and hides the shortcut and count when disabled", async () => {
  mocks.admin.mockRejectedValueOnce(new Error("denied"));
  await expect(page()).rejects.toThrow("denied");
  vi.stubEnv("PUBLIC_BETAS_ENABLED", "false");
  await expect(page()).rejects.toThrow("not found");
  expect(renderToStaticMarkup(await AdminPage())).not.toContain("/admin/betas");
  expect(mocks.count).not.toHaveBeenCalled();
  expect(mocks.listings).not.toHaveBeenCalled();
});

it("uses the same pending queue as the shortcut and only signs submitted media for this page", async () => {
  expect(renderToStaticMarkup(await AdminPage())).toContain("Beta review (3 pending)");
  const first = listing();
  first.mediaIds = ["icon", "banner", "screen", "removed", "foreign"];
  const rows = Array.from({ length: 9 }, (_, i) => i ? { ...listing(), id: "id" + i, mediaIds: ["media" + i] } : first);
  mocks.listings.mockResolvedValue(rows);
  mocks.media.mockResolvedValue(["icon", "banner", "screen", "new", "foreign"].map((id, i) => ({
    id, kind: ["ICON", "BANNER"][i] ?? "SCREENSHOT", projectId: id === "foreign" ? "other" : "project",
    storageKey: id, width: 100, height: 100,
  })));
  const html = await page("constructor", "2");
  const where = pendingReviews;
  expect(mocks.count).toHaveBeenCalledWith({ where });
  expect(mocks.listings).toHaveBeenCalledWith(expect.objectContaining({ where, skip: 8, take: 9 }));
  expect(mocks.media.mock.calls[0][0].where.id.in).not.toContain("media8");
  for (const text of ["Snapshot", "Declared Studio", "publisher@example.test", "Submitted description", "Check navigation",
    "test.app", "a".repeat(64), "b".repeat(64), "SGT", "1 / 2", "/signed/icon", "/signed/banner", "/signed/screen",
    "/api/admin/betas/listing/apk", "Inspect APK", "Approve", "Request changes", "Reject", "Suspend project", "Next", "Previous"]) {
    expect(html).toContain(text);
  }
  expect(html).not.toMatch(/signed\/(new|foreign)|id8|href="\/beta\/|>Feature<|Restore project/);
});

it("keeps image-free submissions eligible and separates the preview from admin checks", () => {
  const html = card(listing());
  for (const text of ["Public preview", "What to test", "About this app", "No images submitted", "Check manually",
    "Publisher identity", "Misleading content", "Useful test", "System checks", "guarantee APK safety"]) {
    expect(html).toContain(text);
  }
  expect(html).toMatch(/<button(?![^>]* disabled=)[^>]*>Approve<\/button>/);
  expect(html).not.toMatch(/Project profile differs|Approval blocked|Listing update|workspace-atmosphere/);
  expect(html).toMatch(/<details(?![^>]*open)[^>]*>.*Signing certificate.*APK checksum.*Inspect APK.*<\/details>/);
  expect(html.split('aria-label="Admin checks"')[0]).not.toContain("publisher@example.test");
});

it("blocks approval when submitted images disappear, even if replaced by unrelated media", () => {
  const row = { ...listing(), mediaIds: ["removed"] };
  const html = card(row, { profileChanged: true, media: [
    { id: "replacement", kind: "ICON", url: "/signed/replacement", position: 0, width: 100, height: 100 },
  ] });
  expect(html).toContain("Project profile differs");
  expect(html).toContain("Missing submitted images: 1 of 1");
  expect(html).not.toMatch(/No images submitted|signed\/replacement/);
  expect(html).toMatch(/<button[^>]* disabled=[^>]*>Approve<\/button>/);
  expect(html).toContain(">Request changes<");
  expect(html).toContain(">Reject<");
});

it.each(["full", "closed"])("allows a proposed update on an active %s beta without overriding other checks", seats => {
  const row = { ...listing(), closedAt: seats === "closed" ? date : null };
  row.release._count.enrollments = seats === "full" ? row.maxSeats : 0;
  const html = card(row, { isUpdate: true, profileChanged: true });
  expect(html).toContain("Proposed update");
  expect(html).toContain("keeps the current listing live");
  expect(html).toContain("Project profile differs");
  expect(html).toMatch(/<button(?![^>]* disabled=)[^>]*>Approve<\/button>/);
  if (seats === "closed") expect(card(row)).not.toContain(">Approve<");
  expect(card(row, { isUpdate: true, active: false })).not.toContain(">Approve<");
  row.release.buildAsset.androidDebugCertificate = true;
  expect(card(row, { isUpdate: true })).not.toContain(">Approve<");
});

it("distinguishes requested changes from a rejection on a reviewed update", () => {
  const row = { ...listing(), review: "REJECTED", changesRequested: true };
  expect(card(row, { isUpdate: true })).toContain(">Changes requested<");
  expect(card(row, { isUpdate: true })).not.toMatch(/>Approve<|>Request changes<|>Reject<|>REJECTED</);
  row.changesRequested = false;
  expect(card(row, { isUpdate: true })).toContain(">REJECTED<");
});

it.each(["ARCHIVED", "deleted"])("retains unresolved reports on %s unlisted builds without reporter data", async status => {
  const row = listing();
  row.review = "APPROVED";
  row.mode = "UNLISTED";
  if (status === "deleted") row.release.deletedAt = date;
  else row.release.status = status;
  row.release.project.owner.emailVerified = false;
  mocks.reports.mockResolvedValue([{ id: "report", reason: "Spam", details: "Unexpected ads", createdAt: date, listing: row }]);
  const html = await page("reports", "-5");
  const query = mocks.reports.mock.calls[0][0];
  expect(query.where).toEqual({ resolvedAt: null });
  expect(query).toMatchObject({ skip: 0, take: 9 });
  expect(Object.keys(query.select).sort()).toEqual(["createdAt", "details", "id", "listing", "reason"]);
  expect(html).toContain("Spam");
  expect(html).toContain("Unexpected ads");
  expect(html).toContain("not accepting testers");
  expect(html).toContain("Resolve report");
  expect(html).toContain("Suspend project");
  expect(html).not.toMatch(/publisher@example|>Feature<|>Approve<|>Reject<|href="\/beta\//);
  expect(html.includes("Inspect APK")).toBe(status === "ARCHIVED");
});

it("offers promotion and a public test link only on open, approved public listings", async () => {
  const row = listing();
  row.review = "APPROVED";
  mocks.listings.mockResolvedValue([row]);
  const html = await page("live");
  expect(mocks.listings.mock.calls[0][0].where).toEqual({ review: "APPROVED", release: activeBetaRelease });
  expect(html).toContain('href="/beta/listing"');
  expect(html).toContain(">Feature<");
  expect(html).not.toMatch(/>Approve<|>Reject<|>Unfeature</);
  row.mode = "UNLISTED";
  expect(await page("live")).not.toMatch(/href="\/beta\/|>Feature</);
  row.mode = "PUBLIC";
  row.release._count.enrollments = 2;
  expect(await page("live")).not.toMatch(/href="\/beta\/|>Feature</);
  row.featured = true;
  expect(await page("live")).toContain(">Unfeature<");
});

it("allows restoration only from the suspended listing, including when archived", async () => {
  const row = listing();
  row.review = "SUSPENDED";
  row.release.status = "ARCHIVED";
  row.release.project.betaSuspendedAt = date;
  mocks.listings.mockResolvedValueOnce([row]);
  const html = await page("suspended");
  expect(mocks.listings.mock.calls[0][0].where).toEqual({ review: "SUSPENDED" });
  expect(html).toContain("Restore project");
  expect(html).toContain("not accepting testers");
  expect(html).not.toContain("Suspend project");
  row.review = "APPROVED";
  mocks.reports.mockResolvedValue([{ id: "report", createdAt: date, listing: row }]);
  const other = await page("reports");
  expect(other).toContain("Resolve report");
  expect(other).not.toMatch(/Restore project|Suspend project|>Feature<|href="\/beta\//);
});

it("shows rejected submissions and the builder note without approval controls", async () => {
  mocks.listings.mockResolvedValue([{ ...listing(), review: "REJECTED", reviewNote: "Update the description." }]);
  const html = await page("rejected");
  expect(mocks.listings.mock.calls[0][0].where).toEqual({
    withdrawnAt: null, mode: "PUBLIC", OR: [
      { review: "REJECTED" },
      { review: "APPROVED", revision: { status: { in: ["REJECTED", "CHANGES_REQUESTED"] } } },
    ],
  });
  expect(html).toContain("Update the description.");
  expect(html).not.toMatch(/>Approve<|>Reject<|>Feature<|Restore project/);
});

it.each(["approve", "feature", "unfeature"] as const)("sends only action and listing version for %s", action => {
  expect(reviewPayload(action, target, "Ignored")).toEqual({ action, updatedAt: target.updatedAt });
});

it.each(["requestChanges", "reject", "suspend", "restore", "resolve"] as const)("checks trimmed note length and report scope for %s", action => {
  for (const note of ["", " 1234 ", "a".repeat(501)]) expect(reviewPayload(action, target, note, true)).toBeNull();
  for (const note of ["12345", "a".repeat(500)]) {
    expect(reviewPayload(action, target, " " + note + " ", true)).toEqual({
      action, updatedAt: target.updatedAt, note, ...(action === "resolve" ? { reportId: target.reportId } : {}),
    });
  }
});

it.each(["approve", "requestChanges", "reject"] as const)("flags only proposed updates for %s", action => {
  const body = { action, updatedAt: target.updatedAt, ...(action === "approve" ? {} : { note: "Reason" }) };
  expect(reviewPayload(action, { ...target, isUpdate: false }, " Reason ")).toStrictEqual(body);
  expect(reviewPayload(action, { ...target, isUpdate: true }, " Reason ")).toStrictEqual({ ...body, revision: true });
});

it.each(["feature", "unfeature", "suspend", "restore", "resolve"] as const)("does not change %s on an update", action => {
  expect(reviewPayload(action, { ...target, isUpdate: true }, "Reason", true))
    .toStrictEqual(reviewPayload(action, target, "Reason", true));
});

it("requires explicit project suspension consent and a specific report for resolution", () => {
  expect(reviewPayload("suspend", target, "Reason")).toBeNull();
  expect(reviewPayload("resolve", { ...target, reportId: undefined }, "Reason")).toBeNull();
});
