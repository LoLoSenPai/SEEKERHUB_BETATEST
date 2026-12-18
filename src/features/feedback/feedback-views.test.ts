import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import TesterFeedbackPage from "@/app/(tester)/tester/feedback/page";
import BuilderFeedbackPage from "@/app/(builder)/builder/feedback/page";
import { FeedbackForm } from "./feedback-form";
import { FeedbackNotice } from "./feedback-notice";
import { indexAppLinks } from "./feedback";

const mocks = vi.hoisted(() => ({ findMany: vi.fn(), count: vi.fn(), releases: vi.fn() }));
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
    builderProfile: { findUnique: async () => null },
  },
}));

const releases = [
  { id: "unrelated", projectId: "other", versionName: "3.0", project: { name: "Other" } },
  { id: "latest", projectId: "app", versionName: "2.0", project: { name: "Notes" } },
  { id: "old", projectId: "app", versionName: "1.0", project: { name: "Notes", slug: "notes" } },
];
const report = {
  id: "feedback", releaseId: "old", release: releases[2], type: "BUG", title: "Unable to save",
  description: "My notes disappeared", severity: "HIGH", sentiment: "NEGATIVE", status: "READY_TO_RETEST",
  targetVersion: "2.0", builderReply: "Try saving again", repliedAt: new Date(), replyReadAt: null,
  createdAt: new Date(), updatedAt: new Date(),
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.releases.mockResolvedValue(releases);
  mocks.findMany.mockResolvedValue([report]);
});

it("offers four quick paths and optional sentiment without issue fields initially", () => {
  const html = renderToStaticMarkup(createElement(FeedbackForm, { releaseId: "old" }));
  for (const type of ["GENERAL", "BUG", "IDEA", "INSTALLATION"]) expect(html).toContain('value="' + type + '"');
  expect(html).toContain('name="sentiment"');
  expect(html).toContain('name="description"');
  expect(html).not.toContain('name="severity"');
  expect(html).not.toContain('name="title"');
  expect(html).not.toContain('type="file"');
});

it("limits unread notifications to the tester's accessible releases, including past builds", async () => {
  mocks.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
  const props = { userId: "guest", releases };
  expect(renderToStaticMarkup(await FeedbackNotice(props))).toContain("1 unread builder reply");
  expect(mocks.count).toHaveBeenCalledWith({
    where: { userId: "guest", releaseId: { in: ["unrelated", "latest", "old"] }, repliedAt: { not: null }, replyReadAt: null },
  });
  expect(renderToStaticMarkup(await FeedbackNotice(props))).toBe("");
});

it("surfaces unread replies first, preserves read replies and links the original and retest builds", async () => {
  mocks.findMany.mockResolvedValueOnce([
    { ...report, id: "read", title: "Already seen", replyReadAt: new Date() },
    report,
  ]);
  const html = renderToStaticMarkup(await TesterFeedbackPage());
  expect(mocks.findMany.mock.calls[0][0].where).toEqual({ userId: "guest", releaseId: { in: ["unrelated", "latest", "old"] } });
  expect(html).toContain("1 unread builder reply");
  expect(html).toContain("New builder reply");
  expect(html.match(/Mark as read/g)).toHaveLength(1);
  expect(html.match(/Try saving again/g)).toHaveLength(2);
  expect(html.indexOf("Unable to save")).toBeLessThan(html.indexOf("Already seen"));
  expect(html).toContain("Ready to retest");
  expect(html).toContain("/tester/releases/old");
  expect(html).toContain("/tester/releases/latest");
  expect(html).toContain("Retest 2.0");
});

it("uses the latest accessible build when the named version only exists for another app", () => {
  const link = indexAppLinks(releases);
  expect(link("app", { status: "FIXED", targetVersion: "3.0" })).toEqual({
    href: "/tester/releases/latest", label: "Back to app",
  });
  expect(link("revoked", { status: "FIXED", targetVersion: "2.0" })).toBeNull();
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
  expect(html).toContain('value="2.0"');
  expect(html).toContain('value="READY_TO_RETEST" selected');
  expect(html).toContain("Save update");
});
