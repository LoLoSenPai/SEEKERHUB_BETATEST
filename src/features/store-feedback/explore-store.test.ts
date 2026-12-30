import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import ExplorePage, { generateMetadata } from "@/app/explore/page";

const m = vi.hoisted(() => ({
  betasEnabled: vi.fn(), storeEnabled: vi.fn(), session: vi.fn(), wallets: vi.fn(),
  betas: vi.fn(), store: vi.fn(), dashboard: vi.fn(), link: vi.fn(),
}));
vi.mock("@/src/features/betas/policy", () => ({ openBetasEnabled: m.betasEnabled }));
vi.mock("@/src/features/betas/queries", () => ({ getExplore: m.betas, getExploreWallet: m.wallets }));
vi.mock("./enabled", () => ({ isStoreImportEnabled: m.storeEnabled }));
vi.mock("./catalog", () => ({ getStoreCatalog: m.store }));
vi.mock("@/src/lib/session", () => ({ getSession: m.session }));
vi.mock("@/src/lib/env", () => ({ getClientEnv: () => ({ NEXT_PUBLIC_APP_URL: "https://hub.example.test/" }) }));
vi.mock("@/src/components/layout/dashboard-frame", () => ({ DashboardFrame: m.dashboard }));
vi.mock("@/src/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("not found"); }, useRouter: () => ({}),
}));
vi.mock("next/link", () => ({ default: m.link, useLinkStatus: () => ({ pending: false }) }));

const empty = { cards: [], count: 0, page: 1, pages: 1 };
const app = {
  id: "live-id", name: "Paper Kite", packageName: "test.paper.kite",
  versionName: "3.2.1", versionCode: 321, stale: false,
};
async function render(params: Record<string, string | string[] | undefined> = {}) {
  return renderToStaticMarkup(await ExplorePage({ searchParams: Promise.resolve(params) }));
}

beforeEach(() => {
  vi.resetAllMocks();
  m.betasEnabled.mockReturnValue(true);
  m.storeEnabled.mockReturnValue(true);
  m.session.mockResolvedValue(null);
  m.betas.mockResolvedValue(empty);
  m.store.mockResolvedValue({ ...empty, q: "" });
  m.dashboard.mockImplementation(({ children }) => children);
  m.link.mockImplementation(({ prefetch, ...props }: ComponentProps<"a"> & { prefetch?: boolean }) =>
    createElement("a", { ...props, "data-prefetch": String(prefetch) }));
});

it("shares the Store view without a search term or a beta download preview", async () => {
  const metadata = await generateMetadata({ searchParams: Promise.resolve({ view: "store", q: "private-query", page: "3" }) });
  expect(metadata.openGraph).toMatchObject({ url: "https://hub.example.test/explore?view=store", title: "Store app feedback | SeekerHub" });
  expect(JSON.stringify(metadata)).not.toMatch(/private-query|beta|download/i);
});

it.each([{}, { view: "store" }])("keeps all of Explore unavailable when betas are disabled: %o", async params => {
  m.betasEnabled.mockReturnValue(false);
  await expect(render(params)).rejects.toThrow("not found");
  expect(m.store).not.toHaveBeenCalled();
  expect(m.betas).not.toHaveBeenCalled();
});

it("ignores the Store URL and leaves beta controls and links unchanged when import is off", async () => {
  m.storeEnabled.mockReturnValue(false);
  const normal = await render();
  expect(await render({ view: "store" })).toBe(normal);
  expect(normal).not.toMatch(/Explore views|Store apps|view=store/);
  expect(normal).toContain("Publish your own beta");
  expect(m.store).not.toHaveBeenCalled();
});

it("defaults to Betas and keeps beta search, filters, listings and pagination", async () => {
  m.betas.mockResolvedValue({ cards: [{
    id: "beta-id", media: [], name: "Kite", publisherName: "Paper", category: "TOOLS",
    audience: "ANDROID", joined: true, description: "Fold paper", size: "1 MB",
  }], count: 13, page: 1, pages: 2 });
  const html = await render({ q: " kite ", category: "TOOLS", access: "ANDROID" });
  expect(html).toMatch(/href="\/explore"[^>]*aria-current="page"[^>]*>.*?Betas<\/a>/);
  expect(html).toContain('href="/explore?view=store"');
  expect(html).toContain('aria-label="Find a beta"');
  expect(html).toContain('href="/beta/beta-id"');
  expect(html).toContain("APK beta");
  expect(html).toContain("Joined");
  expect(html).toContain("View beta");
  expect(html).not.toContain("Join beta");
  expect(html).not.toContain("Give private feedback");
  expect(html).toContain('href="/explore?q=kite&amp;category=TOOLS&amp;access=ANDROID&amp;page=2"');
  expect(m.store).not.toHaveBeenCalled();
});

it("keeps the beta invitation, access and seats with the approved media", async () => {
  m.betas.mockResolvedValue({ ...empty, count: 1, cards: [{
    id: "beta-id", name: "Kite", publisherName: "Paper", category: "TOOLS",
    audience: "SGT", joined: false, featured: true, remaining: 1, testingFocus: "Fold paper",
    media: [
      { kind: "BANNER", id: "cover", url: "https://media.test/cover", width: 800, height: 400 },
      { kind: "ICON", id: "icon", url: "https://media.test/icon", width: 128, height: 128 },
    ],
  }] });
  const card = (await render()).match(/<article.*?<\/article>/s)![0];
  expect(card).toContain('aria-label="View Kite beta"');
  expect(card).toContain("Featured beta");
  expect(card).toContain("Fold paper");
  expect(card).toContain("SGT required");
  expect(card).toContain("1 spot left");
  expect(card).toContain("Join beta");
  expect(card.match(/referrerpolicy="no-referrer"/gi)).toHaveLength(2);
  expect(card).not.toMatch(/_next\/image|\.apk|\/live\//);
});

it("offers private feedback without prefetch or beta queries when Store media is absent", async () => {
  m.store.mockResolvedValue({ ...empty, q: "", cards: [app], count: 1 });
  const html = await render({ view: "store" });
  const content = html.split("<main")[1].split("</main>")[0];
  expect(content).toMatch(/href="\/explore\?view=store"[^>]*aria-current="page"[^>]*>.*?Store apps<\/a>/);
  expect(content).toContain('href="/explore"');
  expect(content).toContain("Solana Mobile dApp Store");
  expect(content).toContain(app.name);
  expect(content).not.toContain(app.packageName);
  expect(content).toContain("Live on the Store");
  expect(content).toContain("Give private feedback");
  expect(content).toContain('aria-labelledby="name-live-id feedback-live-id"');
  expect(content).toContain('id="name-live-id"');
  expect(content).toContain('id="feedback-live-id"');
  expect(content).toMatch(/<a[^>]*href="\/live\/live-id"[^>]*data-prefetch="false"/);
  expect(content).not.toMatch(/<img|\/beta\/|Categories|Access requirements/i);
  expect(content.replace(/<[^>]+>/g, " ")).not.toMatch(/latest|APK|install|join|reviews/i);
  expect(m.betas).not.toHaveBeenCalled();
  expect(m.wallets).not.toHaveBeenCalled();
});

it("shows only the Store icon, banner and plain text description in Explore", async () => {
  m.store.mockResolvedValue({ ...empty, q: "", count: 1, cards: [{
    ...app, listingIcon: "https://store.test/icon", listingBanner: "https://store.test/banner",
    listingDescription: "Paper <kite>", listingScreenshots: ["https://store.test/shot"],
  }] });
  const html = await render({ view: "store" });
  const card = html.match(/<article.*?<\/article>/s)![0];
  expect(card).toContain("Paper &lt;kite&gt;");
  expect(card).toContain('src="https://store.test/icon"');
  expect(card).toContain('src="https://store.test/banner"');
  expect(card.match(/referrerpolicy="no-referrer"/gi)).toHaveLength(2);
  expect(card).not.toMatch(/store.test\/shot|_next\/image/);
});

it.each([true, false])("keeps package search but omits technical details from the card (stale: %s)", async stale => {
  m.store.mockResolvedValue({ ...empty, q: app.packageName, cards: [{ ...app, stale }], count: 1 });
  const html = await render({ view: "store", q: app.packageName });
  expect(html).toContain(`value="${app.packageName}"`);
  const card = html.match(/<article.*?<\/article>/s)![0];
  expect(card).toContain('href="/live/live-id"');
  expect(card).toContain("Give private feedback");
  const copy = card.replace(/<[^>]+>/g, " ");
  expect(copy).not.toContain(app.packageName);
  expect(copy).not.toContain(app.versionName);
  expect(copy).not.toContain(String(app.versionCode));
  expect(copy).not.toMatch(/latest|Verified version|Check version on open/i);
});

it("uses a short fallback when the catalog only has a package name", async () => {
  m.store.mockResolvedValue({ ...empty, q: "", cards: [{ ...app, name: app.packageName }], count: 1 });
  const html = await render({ view: "store" });
  expect(html).toMatch(/<h3[^>]*>kite<\/h3>/);
  expect(html).not.toContain(app.packageName);
});

it("resets the page on search and keeps the normalized query in pagination and sign-in", async () => {
  const q = "Kite & Co+";
  const params = { view: "store", q: " " + q, page: "3", category: "TOOLS" };
  m.store.mockResolvedValue({ cards: [app], count: 37, q, page: 3, pages: 4 });
  const html = await render(params);
  expect(m.store).toHaveBeenCalledWith(params);
  const form = html.match(/<form.*?<\/form>/s)?.[0];
  expect(form).toContain('action="/explore"');
  expect(form).toMatch(/type="hidden"[^>]*name="view"[^>]*value="store"/);
  expect(form).toMatch(/type="search"[^>]*maxLength="80"[^>]*name="q"[^>]*value="Kite &amp; Co\+"/i);
  expect(form).not.toMatch(/name="(category|access|page)"/);
  expect(form).toContain('href="/explore?view=store"');
  expect(html).toContain('href="/explore?view=store&amp;q=Kite+%26+Co%2B&amp;page=2"');
  expect(html).toContain('href="/explore?view=store&amp;q=Kite+%26+Co%2B&amp;page=4"');
  expect(html).toContain("returnTo=" + encodeURIComponent("/explore?view=store&q=Kite+%26+Co%2B&page=3"));
});

it("distinguishes an empty catalog from a search with no matches", async () => {
  const html = await render({ view: "store" });
  expect(html).toContain("No Store apps yet");
  expect(html).not.toMatch(/Results pages|Show all Store apps/);
  m.store.mockResolvedValue({ ...empty, q: "missing" });
  const filtered = await render({ view: "store", q: "missing" });
  expect(filtered).toContain("No matching Store apps");
  expect(filtered).toMatch(/href="\/explore\?view=store"[^>]*>Show all Store apps/);
});

it("keeps the tester frame and primary wallet without loading beta listings", async () => {
  m.session.mockResolvedValue({ user: { id: "tester", email: "tester@example.test" } });
  m.wallets.mockResolvedValue([{ address: "primary-wallet", isPrimary: true }]);
  await render({ view: "store" });
  expect(m.wallets).toHaveBeenCalledWith("tester");
  expect(m.dashboard.mock.calls[0][0]).toMatchObject({
    kind: "tester", currentPath: "/explore", identityWalletAddress: "primary-wallet",
  });
  expect(m.betas).not.toHaveBeenCalled();
});
