import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import BuilderDashboardPage from "@/app/(builder)/builder/page";

const data = vi.hoisted(() => ({ dashboard: vi.fn(), links: vi.fn(), store: vi.fn() }));
vi.mock("./queries", () => ({ getBuilderDashboard: data.dashboard }));
vi.mock("./beta-progress", () => ({ betaSummaries: () => new Map(), nextStep: () => null }));
vi.mock("@/src/features/project-media/queries", () => ({ getLibraryIcons: () => new Map() }));
vi.mock("@/src/features/store-feedback/catalog", () => ({ getLiveLinks: data.links }));
vi.mock("@/src/features/store-feedback/summaries", () => ({ storeSummaries: data.store }));
vi.mock("@/src/features/store-feedback/enabled", () => ({ isStoreImportEnabled: () => true }));
vi.mock("@/src/components/layout/dashboard-frame", () => ({
  DashboardFrame: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/src/lib/session", () => ({
  requireBuilderSession: () => ({
    user: { id: "owner" },
    builderProfile: { maxProjects: 4, usedStorageBytes: 0n, reservedStorageBytes: 0n, maxStorageBytes: 100n, maxApkBytes: 10n },
  }),
}));
vi.mock("@/src/lib/env", () => ({ getClientEnv: () => ({ NEXT_PUBLIC_APP_URL: "https://hub.example.test/" }) }));
vi.mock("@/src/lib/invite", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

function project(id: string, releases: object[] = []) {
  return { id, slug: id, name: id, releases, inviteLinks: [], betaSuspendedAt: null };
}

async function render(projects: ReturnType<typeof project>[], retainedProjectCount: number, links: object[] = []) {
  data.dashboard.mockResolvedValue({ projects, stats: { retainedProjectCount, releaseCount: 0 } });
  data.links.mockResolvedValue(links);
  data.store.mockResolvedValue(new Map(projects.map(({ id }, index) => [id, links[index] && { ...links[index], status: "ACTIVE" }])));
  return renderToStaticMarkup(await BuilderDashboardPage());
}

it("counts trash even when no active projects remain and keeps a single quota link", async () => {
  for (const projects of [[], [project("kite")]]) {
    const html = await render(projects, 4);
    expect(html).toContain("4 / 4 slots used");
    expect(html).toContain(projects.length + " active");
    expect(html).toContain((4 - projects.length) + " in trash");
    expect(html.match(/href="\/builder\/trash"/g)).toHaveLength(1);
    expect(html).not.toContain("/builder/apps/new");
    expect(html).toContain("/builder/import");
  }
});

it("puts replies ahead of unread counts and only offers quick copy on a fresh public Store page", async () => {
  const live = {
    version: "1", liveId: "e3f133f4-4f4e-4d05-bd7f-231f65399564", isPublic: true, visibility: "PUBLIC",
    total: 8, unread: 0, needsReply: 0, retests: 0, fixed: 0, stale: false,
  };
  const links = [
    { ...live, projectId: "quiet", unread: 8, isPublic: false, visibility: "UNLISTED", liveId: "unlisted" },
    { ...live, projectId: "urgent", needsReply: 2 },
    { ...live, projectId: "old", stale: true, liveId: "32ad4ca6-236e-4164-8727-14fb894b3211" },
    { ...live, projectId: "private", isPublic: false, visibility: "PRIVATE", liveId: "private" },
  ].map(link => ({ ...link, name: link.projectId }));
  const html = await render(links.map(link => project(link.projectId)), 4, links);
  const cards = html.match(/<article\b.*?<\/article>/gs) ?? [];
  expect(cards).toHaveLength(4);
  expect(cards[0]).toContain("2 need a reply");
  expect(cards[0]).toContain("Copy permanent link");
  expect(html.match(/Copy permanent link/g)).toHaveLength(1);
  expect(html.match(/href="\/builder\/apps\/urgent"/g)).toHaveLength(1);
  expect(html).not.toMatch(/Upload APK|Manage build/);
});

it("keeps one management link for a listing and direct sharing for eligible builds", async () => {
  const build = { id: "first", status: "PUBLISHED", versionName: "1", _count: { feedbackReports: 1, enrollments: 1 } };
  const html = await render([
    project("listed", [{ ...build, betaListing: { mode: "PUBLIC", review: "APPROVED", maxSeats: 2 } }]),
    project("direct", [{ ...build, accessPolicy: { requireInviteAcceptance: false } }, { id: "next", status: "DRAFT", _count: { feedbackReports: 0 } }]),
  ], 3);
  expect(html.match(/href="\/builder\/apps\/listed\/releases\/first"/g)).toHaveLength(1);
  expect(html).not.toContain("Manage beta");
  expect(html).toContain("1 / 2 places filled");
  expect(html).toContain("Copy release link");
  expect(html).toContain("/builder/apps/direct/releases/next");
  expect(html).toContain("/builder/apps/new");
});
