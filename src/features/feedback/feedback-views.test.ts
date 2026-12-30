import { createElement, useState, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import TesterFeedbackPage from "@/app/(tester)/tester/feedback/page";
import BuilderFeedbackPage from "@/app/(builder)/builder/feedback/page";
import { FeedbackForm } from "./feedback-form";
import { FeedbackInbox } from "./feedback-inbox";
import { getProjectTesterLabel } from "@/src/lib/tester-identity.server";
import { FeedbackNotice } from "./feedback-notice";
import { ReportCard } from "./report-card";
import { useDraftRevision } from "./report-actions";

const mocks = vi.hoisted(() => ({ findMany: vi.fn(), count: vi.fn(), releases: vi.fn(), builds: vi.fn() }));
const storeActivity = vi.hoisted(() => vi.fn());
vi.mock("@/src/features/store-feedback/catalog", () => ({ getLiveLinks: storeActivity }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/src/components/layout/dashboard-frame", () => ({
  DashboardFrame: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/src/components/layout/project-frame", () => ({
  ProjectFrame: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/src/features/projects/workspace", () => ({
  getWorkspaceSession: async () => ({ user: { id: "owner", email: "owner@example.test" } }),
}));
vi.mock("./feedback-inbox-header", async importOriginal => ({
  ...await importOriginal<typeof import("./feedback-inbox-header")>(),
  InboxHeader: () => null,
}));
vi.mock("@/src/lib/session", () => ({
  requireTesterSession: async () => ({ user: { id: "guest", isAnonymous: true } }),
  requireBuilderSession: async () => ({ user: { id: "owner", email: "owner@example.test" } }),
}));
vi.mock("@/src/features/projects/queries", () => ({
  getAccessibleReleasesForUser: mocks.releases, getTesterIdentity: async () => null,
}));
vi.mock("@/src/lib/db", () => ({
  prisma: {
    feedbackReport: { findMany: mocks.findMany, count: mocks.count, fields: { repliedAt: "repliedAt" } },
    release: { findMany: mocks.builds },
    betaListing: { findMany: async () => [] },
    builderProfile: { findUnique: async () => null },
  },
}));

const releases = [
  { id: "unrelated", projectId: "other", versionName: "3.0", versionCode: 8, project: { name: "Other", slug: "other" } },
  { id: "latest", projectId: "app", versionName: "2.0", versionCode: 43, project: { name: "Notes", slug: "notes" } },
  { id: "old", projectId: "app", versionName: "1.0", versionCode: 1, project: { name: "Notes", slug: "notes" } },
  { id: "target", projectId: "app", versionName: "2.0", versionCode: 42, project: { name: "Notes", slug: "notes" } },
];
const report = {
  user: { id: "private-id", name: "Wallet tester", isAnonymous: false, email: "temp-user@seekerhub.local" },
  id: "feedback", releaseId: "old", release: releases[2], type: "BUG", title: "Unable to save",
  description: "My notes disappeared", severity: "HIGH", sentiment: "NEGATIVE", status: "READY_TO_RETEST",
  targetVersion: "2.0", builderReply: "Try saving again", repliedAt: new Date(), replyReadAt: null,
  createdAt: new Date(), updatedAt: new Date(),
  targetReleaseId: "target", notifyByEmail: true, screenshot: { reportId: "feedback" },
  deviceContextJson: { platform: "Android", browser: "Chrome" },
  retests: [{ id: "result", releaseId: "old", fixed: false, createdAt: new Date() }],
};

const messages = [
  { id: "first", author: "BUILDER", body: "Which screen?", createdAt: new Date("2026-01-02T09:00:00Z") },
  { id: "second", author: "TESTER", body: "Editor\n<Save>", createdAt: new Date("2026-01-02T09:01:00Z") },
];

beforeEach(() => {
  vi.resetAllMocks();
  storeActivity.mockResolvedValue([]);
  mocks.releases.mockResolvedValue(releases.map(build => ({ ...build, canSubmitFeedback: true })));
  mocks.builds.mockResolvedValue(releases.map(build => ({ ...build, status: "PUBLISHED", _count: { feedbackReports: 1 } })));
  mocks.findMany.mockResolvedValue([report]);
});

it("pins a draft across refreshes until review, then protects the retained text again", () => {
  const states: [string, boolean][] = [];
  function Draft() {
    // Render-phase updates exercise the same hook state without a browser or mocked React.
    const [step, advance] = useState(0);
    const lock = useDraftRevision(["a", "b", "b", "b", "c", "d"][step]);
    states.push([lock.revision, lock.stale]);
    if (step === 0 || step === 1) lock.begin();
    if (step === 2) lock.review();
    if (step === 4) lock.reset();
    if (step < 5) advance(step + 1);
    return null;
  }
  renderToStaticMarkup(createElement(Draft));
  expect(states).toEqual([["a", false], ["a", true], ["a", true], ["b", false], ["b", true], ["d", false]]);
});

it("offers four quick paths and optional sentiment without issue fields initially", () => {
  const html = renderToStaticMarkup(createElement(FeedbackForm, { releaseId: "old", versions: [releases[2]], canEmail: false }));
  for (const type of ["GENERAL", "BUG", "IDEA", "INSTALLATION"]) expect(html).toContain('value="' + type + '"');
  expect(html).toContain('name="sentiment"');
  expect(html).toContain('name="description"');
  expect(html).not.toContain('name="severity"');
  expect(html).not.toContain('name="title"');
  expect(html).toContain('type="file"');
  expect(html).not.toContain('name="notifyByEmail"');
});

it("limits unread notifications to the tester's accessible releases, including past builds", async () => {
  mocks.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
  const props = { userId: "guest", releases };
  expect(renderToStaticMarkup(await FeedbackNotice(props))).toContain("1 unread builder update");
  expect(mocks.count).toHaveBeenCalledWith({
    where: { userId: "guest", releaseId: { in: releases.map(r => r.id) }, repliedAt: { not: null },
      OR: [{ replyReadAt: null }, { replyReadAt: { lt: "repliedAt" } }] },
  });
  expect(renderToStaticMarkup(await FeedbackNotice(props))).toBe("");
});

it("surfaces unread replies first, preserves read replies and links the original and retest builds", async () => {
  mocks.findMany.mockResolvedValueOnce([
    { ...report, id: "read", title: "Already seen", replyReadAt: new Date() },
    report,
  ]);
  const html = renderToStaticMarkup(await TesterFeedbackPage({ searchParams: Promise.resolve({}) }));
  expect(mocks.findMany.mock.calls[0][0].where).toEqual({ userId: "guest", releaseId: { in: releases.map(r => r.id) } });
  expect(html).toContain("1 unread builder update");
  expect(html).toContain("New builder reply");
  expect(html.match(/Mark as read/g)).toHaveLength(1);
  expect(html.match(/Try saving again/g)).toHaveLength(2);
  expect(html.indexOf("Unable to save")).toBeLessThan(html.indexOf("Already seen"));
  expect(html).toContain("Ready to retest");
  expect(html).toContain("/tester/releases/old");
  expect(html).toContain("/tester/releases/target");
  expect(html).not.toContain("/tester/releases/latest");
  expect(html).toContain("Retest 2.0 (#42)");
  expect(html).toContain(">Fixed</button>");
  expect(html).toContain(">Still happening</button>");
  expect(html).toContain("Turn off emails for this report");
  expectEvidence(html);
});

function expectEvidence(html: string) {
  expect(html).toContain("Retest history");
  expect(html).toContain("Still happening");
  expect(html).toContain("Android / Chrome");
  expect(html).toContain("/api/feedback/feedback/screenshot");
  expect(mocks.findMany.mock.calls[0][0].select.screenshot).toEqual({ select: { reportId: true } });
}

it.each([null, "missing", "unrelated", "target"])("never guesses a legacy or unavailable target: %s", async targetReleaseId => {
  if (targetReleaseId === "target") mocks.releases.mockResolvedValue(releases.map(build => ({ ...build, canSubmitFeedback: false })));
  mocks.findMany.mockResolvedValueOnce([{ ...report, targetReleaseId }]);
  const html = renderToStaticMarkup(await TesterFeedbackPage({ searchParams: Promise.resolve({}) }));
  expect(html).toContain("retest build is unavailable");
  if (!targetReleaseId) expect(html).toContain("Previous version note: 2.0");
  expect(html).not.toMatch(/\/tester\/releases\/(latest|target|unrelated)/);
  expect(html).not.toContain(">Fixed</button>");
});

it("keeps the result visible after responding without offering another submission", async () => {
  mocks.findMany.mockResolvedValueOnce([{
    ...report, status: "FIXED", replyReadAt: new Date(), notifyByEmail: false,
    retests: [{ ...report.retests[0], releaseId: "target", fixed: true }, ...report.retests],
  }]);
  const html = renderToStaticMarkup(await TesterFeedbackPage({ searchParams: Promise.resolve({}) }));
  expectEvidence(html);
  expect(html).toContain("2.0 (#42)");
  expect(html).not.toContain(">Fixed</button>");
  expect(html).not.toContain(">Still happening</button>");
  expect(html).not.toContain("Turn off emails");
});

it("only serializes a project label, even when nested objects contain private fields", () => {
  const row = {
    ...report, userId: "private-id", user: { ...report.user, wallets: [{ address: "private-address" }] },
    deviceContextJson: { ...report.deviceContextJson, email: "private-email" },
    messages: [{ id: "msg", author: "TESTER", body: "Hi", createdAt: new Date(), sender: "private-sender" }],
    type: "BUG", severity: "HIGH", sentiment: "NEGATIVE", status: "READY_TO_RETEST",
  } as const;
  const { props } = FeedbackInbox({
    reports: [{ ...row, messages: [...row.messages] }], showApp: true, targets: [], children: null,
  });
  expect(props.reports[0].testerLabel).toBe(getProjectTesterLabel("notes", row.user));
  expect(props.reports[0].deviceContextJson).toEqual(report.deviceContextJson);
  expect(JSON.stringify(props)).not.toMatch(/private-|seekerhub\.local|Wallet tester|"user"|"userId"|"wallets"/);
});

it("offers the publisher summary for Store-only feedback and distinguishes read NEW reports", async () => {
  mocks.builds.mockResolvedValue([]);
  mocks.findMany.mockResolvedValue([]);
  storeActivity.mockResolvedValue([{
    projectId: "app", name: "Notes", liveId: "one", version: "1.0", total: 1,
    incoming: 1, unread: 0, needsReply: 1, retests: 0, fixed: 0,
  }]);
  const html = renderToStaticMarkup(await BuilderFeedbackPage({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('href="/live/one"');
  expect(html).toContain("1 needs a reply");
  expect(html).not.toMatch(/1 new|1 unread|No beta feedback/);
  expect(html).toContain('role="switch"');
  expect(html).toContain('aria-checked="false"');
  expect(html).toContain("Store and beta feedback across all your apps at most once an hour");
});

it("renders the owner's existing reply, status and version under the selected app", async () => {
  const page = await BuilderFeedbackPage({ searchParams: Promise.resolve({ app: "notes", cursor: "cursor" }) });
  expect(mocks.findMany.mock.calls[0][0].where).toEqual({
    release: { deletedAt: null, project: { ownerId: "owner", deletedAt: null, slug: "notes" } },
    id: { lt: "cursor" },
  });
  const html = renderToStaticMarkup(page);
  expect(mocks.findMany.mock.calls[0][0].select.user.select).toEqual({ id: true, name: true, isAnonymous: true });
  expect(html).toContain(getProjectTesterLabel("notes", report.user));
  expect(html).not.toMatch(/private-id|Wallet tester|seekerhub\.local/);
  expect(html).toContain("Reply or update status");
  expect(html.match(/Try saving again/g)).toHaveLength(1);
  expect(html).toMatch(/<textarea[^>]*name="builderReply"[^>]*><\/textarea>/);
  expect(html).toContain("Feeling: Negative");
  expect(html).toContain('value="target" selected');
  expect(html).toContain("2.0 (#42)");
  expect(html).toContain("2.0 (#43)");
  expectEvidence(html);
  expect(html).toContain('value="READY_TO_RETEST" selected');
  expect(html).toContain("Save update");
});

it("shows the ordered thread once alongside the original report, evidence and retests on both sides", async () => {
  mocks.findMany.mockResolvedValue([{ ...report, messages, repliedAt: messages[0].createdAt }]);
  const tester = renderToStaticMarkup(await TesterFeedbackPage({ searchParams: Promise.resolve({}) }));
  const publisher = renderToStaticMarkup(await BuilderFeedbackPage({ searchParams: Promise.resolve({}) }));
  for (const html of [tester, publisher]) {
    expectEvidence(html);
    expect(html).toContain("Conversation");
    expect(html).toContain("My notes disappeared");
    expect(html).not.toContain("Try saving again");
    expect(html.match(/Which screen\?/g)).toHaveLength(1);
    expect(html.match(/Editor\n&lt;Save&gt;/g)).toHaveLength(1);
    expect(html.indexOf("My notes disappeared")).toBeLessThan(html.indexOf("Which screen?"));
    expect(html.indexOf("Which screen?")).toBeLessThan(html.indexOf("Editor\n&lt;Save&gt;"));
    expect(html).toContain(">Publisher</strong>");
    expect(html).toContain(messages[1].createdAt.toISOString());
  }
  expect(tester).toContain("New builder reply");
  expect(tester).toContain(">Tester</strong>");
  expect(publisher).toContain(`>${getProjectTesterLabel("notes", report.user)}</strong>`);
  expect(publisher).toContain("Reply to tester");
  expect(publisher).toContain("Send reply");
  expect(publisher.indexOf("Send reply")).toBeLessThan(publisher.indexOf("<details"));
  expect(publisher).not.toContain("Mark as read");
});

it.each([true, false, undefined])("only offers a tester reply with explicit permission: %s", canReply => {
  const html = renderToStaticMarkup(createElement(ReportCard, {
    report: { ...report, type: "BUG", severity: "HIGH", sentiment: "NEGATIVE", status: "READY_TO_RETEST", messages: [] },
    href: "/tester/releases/old", releaseName: "Notes", canReply,
  }));
  expect(html.match(/Try saving again/g)).toHaveLength(1);
  if (canReply) {
    expect(html).toContain('for="feedback-reply">Reply to publisher');
    expect(html).toMatch(/<textarea[^>]*name="body"[^>]*maxLength="2000"[^>]*required[^>]*><\/textarea>/i);
    expect(html).toContain("Send reply");
  } else {
    expect(html).not.toContain("Reply to publisher");
    expect(html).not.toContain("Send reply");
  }
});

it.each([null, new Date()])("only flags an unread tester response for the publisher (read at %s)", async builderReadAt => {
  mocks.findMany.mockResolvedValue([{ ...report, messages, testerRepliedAt: messages[1].createdAt, builderReadAt }]);
  const html = renderToStaticMarkup(await BuilderFeedbackPage({ searchParams: Promise.resolve({}) }));
  expect(html.includes("New tester reply")).toBe(!builderReadAt);
  expect(html.includes("Mark as read")).toBe(!builderReadAt);
  expect(html).toContain("Editor");
});

it("labels a textless retest instead of flagging a previously read message", async () => {
  mocks.findMany.mockResolvedValue([{ ...report, messages, repliedAt: new Date("2026-03-01"),
    replyReadAt: new Date("2026-02-01") }]);
  const html = renderToStaticMarkup(await TesterFeedbackPage({ searchParams: Promise.resolve({}) }));
  expect(html).toContain("New retest request");
  expect(html).not.toContain("New builder reply");
  expect(html).toContain("Mark as read");
  expect(html).toContain("Which screen?");
});

it.each([null, new Date()])("acknowledges a retest without inventing a tester message (read at %s)", async builderReadAt => {
  mocks.findMany.mockResolvedValue([{ ...report, status: "IN_PROGRESS", builderReply: null, messages: [],
    testerRepliedAt: report.retests[0].createdAt, builderReadAt }]);
  const html = renderToStaticMarkup(await BuilderFeedbackPage({ searchParams: Promise.resolve({}) }));
  expect(html.includes("New retest result")).toBe(!builderReadAt);
  expect(html.includes("Mark as read")).toBe(!builderReadAt);
  expect(html).not.toContain("New tester reply");
  expect(html).not.toContain("Conversation");
  expect(html).toContain("Still happening");
});
