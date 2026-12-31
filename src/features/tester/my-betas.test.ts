import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import TesterDashboardPage from "@/app/(tester)/tester/page";

const mocks = vi.hoisted(() => ({
  releases: vi.fn(), icons: vi.fn(), updates: vi.fn(), banners: vi.fn(), sign: vi.fn(),
}));
vi.mock("@/src/components/layout/dashboard-frame", () => ({
  DashboardFrame: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/src/lib/session", () => ({ requireTesterSession: async () => ({
  user: { id: "tester", email: "tester@example.test" },
}) }));
vi.mock("@/src/features/projects/queries", () => ({
  getAccessibleReleasesForUser: mocks.releases, getTesterIdentity: async () => null,
}));
vi.mock("@/src/features/project-media/queries", () => ({ getLibraryIcons: mocks.icons }));
vi.mock("@/src/features/betas/library-updates", () => ({ publicUpdates: mocks.updates }));
vi.mock("@/src/features/store-feedback/catalog", () => ({ getLiveLinks: async () => [] }));
vi.mock("@/src/lib/storage/project-media", () => ({ createSignedMediaUrl: mocks.sign }));
vi.mock("@/src/lib/db", () => ({ prisma: {
  feedbackReport: { findMany: async () => [] }, projectMedia: { findMany: mocks.banners },
} }));

const build = {
  id: "available", projectId: "notes", project: { name: "Notes" }, versionCode: 1, versionName: "1.0",
  decision: { canViewMetadata: true, canDownload: true, reasons: [] }, downloadEvents: [], betaListing: null,
};
const locked = {
  ...build, id: "locked", versionCode: 2, versionName: "2.0",
  decision: { canViewMetadata: true, canDownload: false, reasons: [{ blocking: true, code: "WALLET_REQUIRED" }] },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.icons.mockResolvedValue(new Map());
  mocks.updates.mockResolvedValue(new Map());
  mocks.banners.mockResolvedValue([]);
});

it.each([
  ["WALLET_REQUIRED", "Connect wallet"],
  ["WALLET_NOT_ALLOWLISTED", "Connect an eligible wallet"],
  ["GROUP_REQUIRED", "Check tester group access"],
])("separates the downloadable build from the newer %s requirement", async (code, action) => {
  const newest = { ...locked, decision: { ...locked.decision, reasons: [{ code, blocking: true }] } };
  mocks.releases.mockResolvedValue([
    { ...locked, id: "hidden", decision: { ...locked.decision, canViewMetadata: false } }, newest, build,
  ]);
  const html = renderToStaticMarkup(await TesterDashboardPage());
  expect(html.match(/<article\b/g)).toHaveLength(1);
  expect(html.match(/href="\/tester\/releases\/[^"]+"/g)).toEqual([
    'href="/tester/releases/available"', 'href="/tester/releases/locked"',
  ]);
  expect(html).toContain("Open beta");
  expect(html).toContain(action);
  expect(html).not.toContain("<img");
  expect(html).not.toContain("Newer build available");
  expect(mocks.icons).toHaveBeenCalledWith([build]);
  expect(mocks.updates).toHaveBeenCalledWith([newest], "tester");
});

it("does not call an older fallback an update or repeat the locked last request", async () => {
  mocks.releases.mockResolvedValue([{ ...locked, downloadEvents: [{ createdAt: new Date() }] }, build]);
  const html = renderToStaticMarkup(await TesterDashboardPage());
  expect(html.match(/href="\/tester\/releases\/locked"/g)).toHaveLength(1);
  expect(html).toContain("Newer beta 2.0 (#2) · Last APK requested");
  expect(html).not.toMatch(/Newer build available|Resume testing|Open new build/);
});

it("keeps the downloadable update, locked successor and previous feedback target distinct", async () => {
  mocks.releases.mockResolvedValue([
    locked, build,
    { ...build, id: "previous", versionName: "0.9", versionCode: 0, canSubmitFeedback: true,
      downloadEvents: [{ createdAt: new Date() }] },
  ]);
  const html = renderToStaticMarkup(await TesterDashboardPage());
  const links = html.match(/<a\b[^>]*href="\/tester\/releases\/[^"]+"[^>]*>.*?<\/a>/gs);
  expect(links).toHaveLength(3);
  expect(links?.[0]).toMatch(/available".*Open new build/s);
  expect(links?.[1]).toMatch(/locked".*Connect wallet/s);
  expect(links?.[2]).toMatch(/previous".*Open that build to give feedback/s);
  expect(html).toContain("Last APK requested: 0.9 (#0)");
});

it("renders only the chosen snapshot's signed banner and a plain text summary", async () => {
  const listing = { mode: "PUBLIC", review: "APPROVED", withdrawnAt: null, mediaIds: ["cover"] };
  mocks.releases.mockResolvedValue([
    { ...locked, betaListing: { ...listing, mediaIds: ["other-cover"] } },
    { ...build, betaListing: listing, project: {
      name: "Notes", description: "## **Write**\n- [x] _Sync_ [notes](https://example.test)\n![ad](ad.png)\n> Try `offline`",
    } },
  ]);
  mocks.banners.mockResolvedValue([{
    id: "cover", projectId: "notes", storageKey: "private-key", width: 1200, height: 600, position: 0,
  }]);
  mocks.sign.mockResolvedValue("https://media.example.test/signed.webp");
  const html = renderToStaticMarkup(await TesterDashboardPage());
  expect(mocks.banners).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ where: {
    kind: "BANNER", deletedAt: null, project: { deletedAt: null },
    OR: [{ projectId: "notes", id: { in: ["cover"] }, status: { in: ["READY", "RETAINED"] } }],
  } }));
  expect(mocks.sign).toHaveBeenCalledExactlyOnceWith("private-key");
  expect(html).toContain('src="https://media.example.test/signed.webp"');
  expect(html).toContain('referrerPolicy="no-referrer"');
  expect(html).toContain("Write Sync notes Try offline");
  expect(html).not.toMatch(/private-key|ad.png|https:\/\/example.test|\*\*Write/);
});

it("batches private and unlisted banners without inheriting retained or unrelated artwork", async () => {
  const listing = { mode: "UNLISTED", review: "APPROVED", withdrawnAt: null, mediaIds: ["original"] };
  mocks.releases.mockResolvedValue([
    build,
    { ...build, id: "other", projectId: "unlisted", betaListing: listing },
    { ...build, id: "empty", projectId: "empty", betaListing: { ...listing, mediaIds: [] } },
    { ...build, id: "hidden", projectId: "hidden", decision: { ...build.decision, canViewMetadata: false } },
  ]);
  await TesterDashboardPage();
  expect(mocks.banners).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    where: expect.objectContaining({ OR: [
      { projectId: "notes", status: "READY" },
      { projectId: "unlisted", status: "READY", id: { in: ["original"] } },
    ] }),
  }));
  expect(mocks.sign).not.toHaveBeenCalled();
});
