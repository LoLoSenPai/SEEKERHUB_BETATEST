import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ProjectFrame } from "@/src/components/layout/project-frame";
import { Builds } from "./builds";

vi.mock("next/navigation", () => ({
  useRouter: () => ({}), usePathname: () => "/builder/apps/kite",
  useParams: () => ({}), useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/src/components/layout/dashboard-frame", () => ({
  DashboardFrame: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/src/lib/db", () => ({}));
vi.mock("@/src/lib/env", () => ({ getClientEnv: () => ({ NEXT_PUBLIC_APP_URL: "https://hub.example.test/" }) }));
vi.mock("@/src/features/project-media/queries", () => ({}));
vi.mock("@/src/features/releases/actions", () => ({}));
vi.mock("@/src/features/releases/publication-context", () => ({}));
vi.mock("@/src/features/releases/release-upload-form", () => ({}));
vi.mock("./build-detail", () => ({}));
vi.mock("./queries", () => ({}));
vi.mock("./workspace", () => {
  const overview = {
    session: { user: { id: "owner" } }, releases: [], media: [], useStoreIcon: true,
    project: { id: "project", slug: "kite", name: "Kite", storeLink: { ownerId: "owner" } },
  };
  return { getProjectWorkspace: () => overview, getProjectOverview: () => overview };
});
vi.mock("@/src/features/store-feedback/summaries", () => ({
  storeLabel: () => "Connected",
  storeSummaries: () => new Map([["project", {
    projectId: "project", status: "ACTIVE", listingName: "Kite", isPublic: true, version: "1",
    liveId: "e3f133f4-4f4e-4d05-bd7f-231f65399564", revision: "r1", packageName: "test.kite",
  }]]),
}));

it("offers one secondary beta upload below the Store tools, not in the project header", async () => {
  const children = await Builds({ slug: "kite" });
  const html = renderToStaticMarkup(await ProjectFrame({ slug: "kite", children }));
  expect(html).toContain('aria-label="Store feedback" aria-current="page"');
  expect(html).not.toMatch(/Upload build|Invite links|\/builder\/feedback|No builds yet/);
  expect(html.match(/href="\/builder\/apps\/kite\/releases\/new"/g)).toHaveLength(1);
  for (const action of ["Copy permanent link", "Open conversations", "Make private"]) {
    expect(html.split(action)).toHaveLength(2);
    expect(html.indexOf(action)).toBeLessThan(html.indexOf("Add beta APK"));
  }
});
