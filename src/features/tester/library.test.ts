import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TesterDashboardPage from "@/app/(tester)/tester/page";
import TesterFeedbackPage from "@/app/(tester)/tester/feedback/page";
import { BetaHero } from "./beta-hero";

const mocks = vi.hoisted(() => ({ releases: vi.fn(), reports: vi.fn(), listings: vi.fn(), media: vi.fn() }));
const storeActivity = vi.hoisted(() => vi.fn());
vi.mock("@/src/features/store-feedback/catalog", () => ({ getLiveLinks: storeActivity }));
vi.mock("@/src/components/layout/account-menu", () => ({ AccountMenu: () => null }));
vi.mock("@/src/components/layout/workspace-switcher", () => ({ WorkspaceSwitcher: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/src/lib/session", () => ({
  requireTesterSession: async () => ({ user: { id: "guest", isAnonymous: true } }),
}));
vi.mock("@/src/features/projects/queries", () => ({
  getAccessibleReleasesForUser: mocks.releases, getTesterIdentity: async () => null,
}));
vi.mock("@/src/features/project-media/queries", () => ({ getLibraryIcons: mocks.media }));
vi.mock("@/src/lib/db", () => ({ prisma: {
  builderProfile: { findUnique: async () => null },
  feedbackReport: { findMany: mocks.reports },
  betaListing: { findMany: mocks.listings },
} }));

const build = {
  id: "latest", projectId: "notes", project: { name: "Notes" }, versionCode: 2, versionName: "2.0",
  decision: { canViewMetadata: true, canDownload: true, reasons: [] }, canSubmitFeedback: true, downloadEvents: [],
};
const old = {
  ...build, id: "old", versionCode: 1, versionName: "1.0", downloadEvents: [{ createdAt: new Date() }],
};
const thread = {
  id: "first", releaseId: "old", status: "NEW", type: "BUG", severity: "NONE", title: "Editor",
  createdAt: new Date(), updatedAt: new Date(), repliedAt: null, replyReadAt: null, retests: [],
};
const retest = { ...thread, id: "retest", status: "READY_TO_RETEST", targetReleaseId: "next" };
const reply = { ...thread, id: "reply", repliedAt: new Date() };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("PUBLIC_BETAS_ENABLED", "true");
  mocks.releases.mockResolvedValue([build, old]);
  mocks.reports.mockResolvedValue([]);
  mocks.media.mockResolvedValue(new Map());
  storeActivity.mockResolvedValue([]);
});
afterEach(() => { vi.unstubAllEnvs(); });

it("groups the same project but not namesakes, and prioritizes Store retests", async () => {
  const store = { name: "Notes", version: "1.1", icon: null, total: 1, incoming: 1, fixed: 0, unread: 0 };
  storeActivity.mockResolvedValue([
    { ...store, projectId: "other", liveId: "two", retests: 1, needsReply: 1 },
    { ...store, projectId: "notes", liveId: "one", retests: 0, needsReply: 0 },
  ]);
  const html = renderToStaticMarkup(await TesterDashboardPage());
  const app = html.match(/<article\b.*?<\/article>/s)?.[0];
  expect(app).toContain('href="/tester/releases/latest"');
  expect(app).toContain('href="/live/one"');
  expect(app).not.toContain('href="/live/two"');
  expect(html.indexOf('href="/live/two"')).toBeLessThan(html.indexOf("<article"));
  expect(html).toContain("1 ready to retest");
  expect(html).not.toContain("needs a reply");
});

it("ranks merged apps by unread conversations then replies, including retests once", async () => {
  const store = { version: "1.1", icon: null, total: 3, incoming: 0, fixed: 0, retests: 0 };
  storeActivity.mockResolvedValue([
    { ...store, projectId: "a", name: "Radio", liveId: "radio", unread: 1, needsReply: 1 },
    { ...store, projectId: "notes", name: "Notes", liveId: "notes", unread: 1, needsReply: 0 },
    { ...store, projectId: "b", name: "Books", liveId: "books", unread: 0, needsReply: 2, retests: 1 },
  ]);
  const html = renderToStaticMarkup(await TesterDashboardPage());
  expect(html.match(/href="\/live\/[^"]+"/g)).toEqual(['href="/live/radio"', 'href="/live/notes"', 'href="/live/books"']);
  expect(html).toContain('aria-label="Store feedback for Notes"');
  expect(html.match(/1 unread/g)).toHaveLength(2);
  expect(html).toContain("1 needs a reply");
  expect(html).toContain("2 need a reply");
  expect(html).toContain("incl. 1 ready to retest");
});

it("filters beta and Store feedback by project without losing access to all apps", async () => {
  mocks.reports.mockResolvedValue([thread]);
  storeActivity.mockResolvedValue([
    { projectId: "notes", name: "Notes", liveId: "one", version: "1.1", total: 2, retests: 1, unread: 1, needsReply: 1 },
    { projectId: "other", name: "Radio", liveId: "two", version: "1.0", total: 0, retests: 0, unread: 0, needsReply: 0, stale: true },
  ]);
  const filter = async (app: string) => renderToStaticMarkup(await TesterFeedbackPage({ searchParams: Promise.resolve({ app }) }));
  const notes = await filter("notes");
  expect(notes).toContain('href="/live/one"');
  expect(notes).toContain("1 unread");
  expect(notes).toContain("1 ready to retest");
  expect(notes).toContain("Editor");
  expect(notes).not.toContain('href="/live/two"');
  expect(notes).toContain("All apps");
  const radio = await filter("other");
  expect(radio).toContain('href="/live/two"');
  expect(radio).toContain("Open to check for updates");
  expect(radio).not.toContain("unread");
  expect(radio).not.toContain("Editor");
  expect(radio).not.toContain('href="/live/one"');
});

it("keeps the previous APK and links old-build replies and retests without loading the catalog", async () => {
  mocks.reports.mockResolvedValue([thread, reply, retest]);
  const html = renderToStaticMarkup(await TesterDashboardPage());
  expect(mocks.reports).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    where: { userId: "guest", releaseId: { in: ["latest", "old"] } },
  }));
  expect(mocks.listings).not.toHaveBeenCalled();
  expect(mocks.media).toHaveBeenCalledExactlyOnceWith([build]);
  expect(html.match(/<article\b/g)).toHaveLength(1);
  expect(html).toContain("Newer build available");
  expect(html).toContain('href="/tester/releases/latest"');
  expect(html).toContain("Last APK requested: 1.0 (#1)");
  expect(html).toContain('href="/tester/releases/old"');
  expect(html).toContain('href="/tester/feedback#retest"');
  expect(html).toContain('href="/tester/feedback#reply"');
  expect(html).toContain("1 unread builder reply");
  expect(html).not.toContain("/tester/releases/next");
});

it("offers the public update without replacing the joined build or showing a closed offer", async () => {
  mocks.releases.mockResolvedValue([{ ...old, betaListing: { mode: "PUBLIC" }, publishedAt: new Date(0) }]);
  const next = {
    id: "update", closedAt: null, closesAt: null, maxSeats: 2,
    release: { projectId: "notes", versionName: "3.0", publishedAt: new Date(50), _count: { enrollments: 1 } },
  };
  mocks.listings.mockResolvedValue([next]);
  const html = renderToStaticMarkup(await TesterDashboardPage());
  expect(html).toContain('href="/tester/releases/old"');
  expect(html).toContain('href="/beta/update"');
  expect(html).toContain("View new public beta");
  expect(mocks.listings).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ mode: "PUBLIC", review: "APPROVED" }),
  }));
  mocks.listings.mockResolvedValue([{ ...next, maxSeats: 1 }, { ...next, id: "older" }]);
  expect(renderToStaticMarkup(await TesterDashboardPage())).not.toContain('href="/beta/');
});

it("resumes a requested build and opens the most recent conversation even when read", async () => {
  mocks.releases.mockResolvedValue([old]);
  mocks.reports.mockResolvedValue([thread]);
  const html = renderToStaticMarkup(await TesterDashboardPage());
  expect(html).toContain("Resume testing");
  expect(html).toContain('href="/tester/feedback#first"');
  expect(html).toContain("Beta feedback");
  expect(html).not.toContain("Newer build available");
});

it("keeps every pending thread reachable and prioritizes unread retests without duplicating them", async () => {
  mocks.reports.mockResolvedValue([reply, retest, { ...retest, id: "both", repliedAt: new Date() }]);
  const html = renderToStaticMarkup(await TesterDashboardPage());
  expect(html.match(/\/tester\/feedback#\w+/g)).toEqual([
    "/tester/feedback#both", "/tester/feedback#retest", "/tester/feedback#reply",
  ]);
  expect(html).toContain("More messages (1)");
});

it("shows one link when an unread reply is also a retest and keeps access requirements", async () => {
  mocks.releases.mockResolvedValue([{ ...old, decision: {
    canViewMetadata: true, canDownload: false, reasons: [{ blocking: true, code: "SGT_VERIFICATION_EXPIRED" }],
  } }]);
  mocks.reports.mockResolvedValue([{ ...retest, repliedAt: new Date() }]);
  const html = renderToStaticMarkup(await TesterDashboardPage());
  expect(html.match(/href="\/tester\/feedback#retest"/g)).toHaveLength(1);
  expect(html).toContain("1 unread builder update");
  expect(html).toContain("Verify Seeker to download");
  expect(html).not.toContain("Resume testing");
});

it.each([true, false])("only offers Explore when enabled (%s) in empty states", async enabled => {
  vi.stubEnv("PUBLIC_BETAS_ENABLED", String(enabled));
  mocks.releases.mockResolvedValue([]);
  const html = renderToStaticMarkup(await TesterDashboardPage());
  expect(html).toContain("No betas yet");
  expect(html).toContain("Add account recovery");
  expect(mocks.reports).not.toHaveBeenCalled();
  const feedback = renderToStaticMarkup(await TesterFeedbackPage({ searchParams: Promise.resolve({}) }));
  for (const page of [html, feedback]) {
    expect(page.includes("Explore betas")).toBe(enabled);
    expect(page.includes('href="/explore"')).toBe(enabled);
  }
  expect(mocks.listings).not.toHaveBeenCalled();
});

it("prioritizes retests and new replies over read history and preserves the exact join target", async () => {
  mocks.reports.mockResolvedValue([thread, reply, retest]);
  mocks.listings.mockResolvedValue([{
    id: "join", releaseId: "next", release: { projectId: "notes", _count: { enrollments: 1 } }, maxSeats: 2,
  }]);
  const html = renderToStaticMarkup(await TesterFeedbackPage({ searchParams: Promise.resolve({}) }));
  expect(html.match(/<article id="[^"]+"/g)).toEqual(['<article id="retest"', '<article id="reply"', '<article id="first"']);
  expect(html).toContain('href="/beta/join"');
  expect(html).not.toContain("/tester/releases/next");
});

it("labels the tester back link without changing the invite destination", () => {
  const props = { project: build.project, media: [] };
  expect(renderToStaticMarkup(BetaHero({ ...props, backHref: "/tester" }))).toContain('aria-label="Back to My betas"');
  expect(renderToStaticMarkup(BetaHero({ ...props, backHref: "/" }))).toContain('aria-label="Back to SeekerHub"');
});
