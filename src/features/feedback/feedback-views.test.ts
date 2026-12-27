import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import TesterFeedbackPage from "@/app/(tester)/tester/feedback/page";
import BuilderFeedbackPage from "@/app/(builder)/builder/feedback/page";
import { FeedbackForm } from "./feedback-form";
import { FeedbackNotice } from "./feedback-notice";

const mocks = vi.hoisted(() => ({ findMany: vi.fn(), count: vi.fn(), releases: vi.fn(), builds: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/src/components/layout/dashboard-frame", () => ({
  DashboardFrame: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/src/lib/session", () => ({
  requireTesterSession: async () => ({ user: { id: "guest", isAnonymous: true } }),
  requireBuilderSession: async () => ({ user: { id: "owner", email: "owner@example.test" } }),
}));
vi.mock("@/src/lib/tester-identity", () => ({ getTesterIdentityLabel: () => "Guest" }));
vi.mock("@/src/features/projects/queries", () => ({
  getAccessibleReleasesForUser: mocks.releases, getTesterIdentity: async () => null,
}));
vi.mock("@/src/lib/db", () => ({
  prisma: {
    feedbackReport: { findMany: mocks.findMany, count: mocks.count },
    release: { findMany: mocks.builds },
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
  id: "feedback", releaseId: "old", release: releases[2], type: "BUG", title: "Unable to save",
  description: "My notes disappeared", severity: "HIGH", sentiment: "NEGATIVE", status: "READY_TO_RETEST",
  targetVersion: "2.0", builderReply: "Try saving again", repliedAt: new Date(), replyReadAt: null,
  createdAt: new Date(), updatedAt: new Date(),
  targetReleaseId: "target", notifyByEmail: true, screenshot: { reportId: "feedback" },
  deviceContextJson: { platform: "Android", browser: "Chrome" },
  retests: [{ id: "result", releaseId: "old", fixed: false, createdAt: new Date() }],
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.releases.mockResolvedValue(releases.map(build => ({ ...build, canSubmitFeedback: true })));
  mocks.builds.mockResolvedValue(releases.map(build => ({ ...build, status: "PUBLISHED", _count: { feedbackReports: 1 } })));
  mocks.findMany.mockResolvedValue([report]);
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
  expect(renderToStaticMarkup(await FeedbackNotice(props))).toContain("1 unread builder reply");
  expect(mocks.count).toHaveBeenCalledWith({
    where: { userId: "guest", releaseId: { in: releases.map(r => r.id) }, repliedAt: { not: null }, replyReadAt: null },
  });
  expect(renderToStaticMarkup(await FeedbackNotice(props))).toBe("");
});

it("surfaces unread replies first, preserves read replies and links the original and retest builds", async () => {
  mocks.findMany.mockResolvedValueOnce([
    { ...report, id: "read", title: "Already seen", replyReadAt: new Date() },
    report,
  ]);
  const html = renderToStaticMarkup(await TesterFeedbackPage());
  expect(mocks.findMany.mock.calls[0][0].where).toEqual({ userId: "guest", releaseId: { in: releases.map(r => r.id) } });
  expect(html).toContain("1 unread builder reply");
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
  const html = renderToStaticMarkup(await TesterFeedbackPage());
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
  const html = renderToStaticMarkup(await TesterFeedbackPage());
  expectEvidence(html);
  expect(html).toContain("2.0 (#42)");
  expect(html).not.toContain(">Fixed</button>");
  expect(html).not.toContain(">Still happening</button>");
  expect(html).not.toContain("Turn off emails");
});

it("renders the owner's existing reply, status and version under the selected app", async () => {
  const page = await BuilderFeedbackPage({ searchParams: Promise.resolve({ app: "notes", cursor: "cursor" }) });
  expect(mocks.findMany.mock.calls[0][0].where).toEqual({
    release: { deletedAt: null, project: { ownerId: "owner", deletedAt: null, slug: "notes" } },
    id: { lt: "cursor" },
  });
  const html = renderToStaticMarkup(page);
  expect(html).toContain("Reply or update status");
  expect(html).toContain("Try saving again");
  expect(html).toContain("Feeling: Negative");
  expect(html).toContain('value="target" selected');
  expect(html).toContain("2.0 (#42)");
  expect(html).toContain("2.0 (#43)");
  expectEvidence(html);
  expect(html).toContain('value="READY_TO_RETEST" selected');
  expect(html).toContain("Save update");
});
