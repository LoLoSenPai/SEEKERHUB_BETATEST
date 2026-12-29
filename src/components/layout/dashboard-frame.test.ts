import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { DashboardFrame } from "./dashboard-frame";

vi.mock("./account-menu", () => ({ AccountMenu: () => null }));
vi.mock("./workspace-switcher", () => ({ WorkspaceSwitcher: ({ current }: { current: string }) => current }));

afterEach(() => { vi.unstubAllEnvs(); });

function frame(currentPath: string, compactHeader = false, kind: "builder" | "tester" = "tester") {
  return renderToStaticMarkup(DashboardFrame({
    kind, currentPath, compactHeader, title: "Title", subtitle: "", children: "Content",
  }));
}

it.each([
  ["/explore", "/explore"], ["/beta/listing", "/explore"],
  ["/tester", "/tester"], ["/tester/releases/id", "/tester"],
  ["/tester/feedback", "/tester/feedback"], ["/tester/account", "/tester/account"],
  ["/tester/upgrade", "/tester/account"],
])("marks one tester destination in each navigation on %s", (path, active) => {
  vi.stubEnv("PUBLIC_BETAS_ENABLED", "true");
  const html = frame(path, true);
  const navs = html.match(/<nav\b.*?<\/nav>/gs) ?? [];
  expect(navs).toHaveLength(2);
  expect(navs[1]).toContain("grid-cols-4");
  for (const nav of navs) {
    expect(nav.replace(/<[^>]+>/g, "")).toBe("ExploreMy betasFeedbackAccount");
    const current = nav.match(/<a [^>]*aria-current="page"[^>]*>/g);
    expect(current).toHaveLength(1);
    expect(current?.[0]).toContain('href="' + active + '"');
  }
  expect(html).not.toContain("<h1");
  expect(html.match(/testing/g)).toHaveLength(1);
});

it("keeps three actions and both workspace switchers with Explore disabled", () => {
  vi.stubEnv("PUBLIC_BETAS_ENABLED", "false");
  const html = frame("/tester");
  expect(html).not.toContain("/explore");
  expect(html).toContain("grid-cols-3");
  expect(html.match(/testing/g)).toHaveLength(2);
});

it("makes public betas discoverable without leaving Publishing", () => {
  vi.stubEnv("PUBLIC_BETAS_ENABLED", "true");
  const html = frame("/builder/apps/app", true, "builder");
  expect(html).not.toContain("My betas");
  expect(html.match(/href="\/explore"/g)).toHaveLength(2);
  expect(html.match(/href="\/builder\/ai"/g)).toHaveLength(2);
  expect(html).toContain("grid-cols-5");
  expect(html).not.toContain("New app");
  expect(html.match(/publishing/g)).toHaveLength(2);
  expect(html.match(/<a [^>]*aria-current="page"[^>]*>/g)).toEqual([
    expect.stringContaining('href="/builder"'), expect.stringContaining('href="/builder"'),
  ]);
});

it("keeps public discovery out of Publishing when disabled", () => {
  vi.stubEnv("PUBLIC_BETAS_ENABLED", "false");
  const html = frame("/builder", false, "builder");
  expect(html).not.toContain("/explore");
  expect(html).toContain("/builder/ai");
  expect(html).toContain("grid-cols-4");
});
