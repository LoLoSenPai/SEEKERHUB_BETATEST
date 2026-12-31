import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { StorePanel } from "./store-panel";
import type { StoreSummary } from "./summaries";

vi.mock("./summaries", () => ({ storeLabel: (link: StoreSummary) => link.status }));
vi.mock("@/src/features/betas/policy", () => ({ openBetasEnabled: () => true }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

function render(status: StoreSummary["status"], stale = true) {
  return renderToStaticMarkup(createElement(StorePanel, { link: {
    projectId: "project", revision: "r1", liveId: "live", status, stale, reason: null,
    isPublic: false, packageName: "test.paper", version: "3.2", listingName: "Paper Kite",
    listingDescription: "Fold paper", listingIcon: "https://store.test/icon",
    listingBanner: "https://store.test/banner", listingScreenshots: ["https://r2.solanaappstore.com/shot.webp"],
  } }));
}

it.each([true, false])("keeps refresh, visibility and conversations on active projects (stale: %s)", stale => {
  const html = render("ACTIVE", stale);
  expect(html).toContain("Paper Kite");
  expect(html).toContain("Fold paper");
  expect(html.match(/referrerpolicy="no-referrer"/gi)).toHaveLength(3);
  expect(html).toContain("Refresh metadata");
  expect(html).toContain("Make public");
  expect(html).toContain('href="/live/live"');
  expect(html).toMatch(/Refresh metadata.*role="group" aria-label="Store disconnection"[^>]*><button[^>]*>Disconnect Store<\/button>/);
  expect(html).toContain("Store details");
  expect(html).toContain("Private feedback page");
  expect(html.indexOf("Private feedback page")).toBeLessThan(html.indexOf("Store details"));
  expect(html.indexOf("Store details")).toBeLessThan(html.indexOf("Refresh metadata"));
  expect(html).toMatch(/<summary[^>]*>Store details.*?<\/summary>.*?test\.paper.*?Fold paper/);
  expect(html).not.toMatch(/<details[^>]*\sopen[=>\s]/);
});

it.each(["PENDING", "SUSPENDED", "REVOKED"] as const)("never mounts refresh on %s links", status => {
  const html = render(status);
  expect(html).not.toMatch(/Refresh metadata|Make public|Open conversations|<img/);
  expect(html).toContain(status === "PENDING" ? "Withdraw request" : "Reconnect app");
  expect(html).not.toContain("Store disconnection");
});
