import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import Home from "@/app/page";
import ExplorePage from "@/app/explore/page";
import SignInPage from "@/app/(auth)/sign-in/page";

vi.mock("@/src/lib/session", () => ({ getSession: async () => null }));
vi.mock("@/src/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("@/src/components/auth/email-auth-form", () => ({ EmailAuthForm: () => "Email entry" }));
vi.mock("@/src/components/auth/sign-in-wallet", () => ({ SignInWallet: () => null }));
vi.mock("@/src/features/betas/policy", () => ({ openBetasEnabled: () => true }));
const flag = vi.hoisted(() => ({ store: false }));
vi.mock("@/src/features/store-feedback/enabled", () => ({ isStoreImportEnabled: () => flag.store }));
vi.mock("@/src/features/betas/beta-frame", () => ({ BetaFrame: ({ children }: { children: unknown }) => children }));
vi.mock("@/src/features/betas/explore-tools", () => ({ ExploreTools: () => null }));
vi.mock("@/src/features/betas/queries", () => ({
  getExplore: async () => ({ cards: [], count: 0, page: 1, pages: 1 }),
}));

it("shows publishing defaults and expandable storage rules before registration", async () => {
  const html = renderToStaticMarkup(await Home());
  const schema = readFileSync("prisma/schema.prisma", "utf8").split("model BuilderProfile {")[1].split("}")[0];
  function value(field: string) {
    return Number(schema.match(new RegExp(field + String.raw`\s+\w+\s+@default\((\d+)\)`))?.[1]);
  }
  expect(html).toContain(`${value("maxProjects")} app</li>`);
  expect(html).toContain(`${value("maxStoredReleases")} stored builds`);
  expect(html).toContain(`${value("maxApkBytes") / 2 ** 20} MiB max per APK`);
  expect(html).toContain(`${value("maxStorageBytes") / 2 ** 30} GiB total storage`);
  expect(html).toMatch(/<details class="mt-1">.*twice the APK size.*Trash still count.*<\/details>/s);
  expect(html).toMatch(/<footer[^>]*>.*href="\/contact"/s);
  expect(html).toMatch(/data-traffic="publish"[^>]*>Start a beta/);
  expect(html).toMatch(/<button[^>]*data-traffic="demo"/);
  expect(html.match(/data-traffic="explore"/g)).toHaveLength(3);
});

it("offers both journeys only when Store imports are enabled", async () => {
  expect(renderToStaticMarkup(await Home())).not.toContain("Import from Store");
  flag.store = true;
  try {
    const html = renderToStaticMarkup(await Home());
    expect(html).toContain("/sign-in?returnTo=%2Fbuilder%2Fimport");
    expect(html).toContain("/explore?view=store");
    expect(html).toContain("Start a beta");
  } finally { flag.store = false; }
});

it("distinguishes local builds from MCP access and explains all three modes", async () => {
  const html = renderToStaticMarkup(await Home());
  const section = html.match(/<section[^>]*aria-labelledby="ai-heading"[^>]*>(.*?)<\/section>/s)?.[1];
  expect(section).toBeDefined();
  const copy = section!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(copy).toContain("From feedback to release. Fully automated.");
  expect(copy).toMatch(/assistant uses your local tools.*build the APK.*only for apps you authorize/);
  expect(section).toMatch(/<blockquote>.*Aster Trails.*upload a new APK as a draft.*<\/blockquote>/s);
  expect(copy).toMatch(/All three modes can read.*feedback and screenshots/);
  expect(copy).toMatch(/Read Only .*Nothing is uploaded or changed/);
  expect(copy).toContain("Ask Before Acting You confirm every upload and action in your browser");
  expect(copy).toMatch(/Full Access .*without builder confirmation.*Explore moderation still applies/);
});

it("links to AI setup and offers the public skill without signing in", async () => {
  const html = renderToStaticMarkup(await Home());
  expect(html).toMatch(/href="\/builder\/ai"[^>]*>Connect your AI/);
  const download = html.match(/<a\b[^>]*download="SKILL.md"[^>]*>/)?.[0];
  const path = "/skills/seekerhub/SKILL.md";
  expect(download).toContain(`href="${path}"`);
  expect(readFileSync(`public${path}`, "utf8")).toMatch(/^---\r?\nname: seekerhub\r?\n/);
});

it("documents the connector tools and separates upload approval from completed actions", () => {
  const skill = readFileSync("public/skills/seekerhub/SKILL.md", "utf8");
  for (const tool of [
    "get_connection", "list_apps", "list_builds", "get_analytics", "get_feedback",
    "get_feedback_screenshot", "get_action", "reserve_upload", "upload_build", "finalize_upload", "upload_image",
    "create_app", "update_listing", "publish_build", "create_invite", "reply_feedback", "request_retest",
  ]) expect(skill).toContain(`\`${tool}\``);
  expect(skill).toMatch(/`get_connection` with `\{\}`.*READ_ONLY.*ASK.*FULL.*LEGACY.*projectId.*scopes.*expiresAt/s);
  expect(skill).toMatch(/without sending file contents.*`get_action`.*`APPROVED`.*`approvalId`.*`actionId`/s);
  expect(skill).toMatch(/`status: "COMPLETED"`.*`requiresHumanApproval: false`/s);
  expect(skill).toMatch(/`requiresHumanApproval: true`.*`reviewUrl`.*`actionId`/s);
});

it.each(["/builder", "/builder/apps/new", "/tester", "/dashboard", "/builder-tools"])(
  "limits the pre-form reminder to publishing destinations: %s", async returnTo => {
    const html = renderToStaticMarkup(await SignInPage({ searchParams: Promise.resolve({ returnTo }) }));
    if (returnTo.split("/")[1] === "builder") expect(html).toMatch(/Default publishing limits.*Email entry/s);
    else expect(html).not.toContain("Default publishing limits");
  });

it("keeps feedback available on empty Explore and distinguishes publishing from filtering", async () => {
  for (const q of ["", "example"]) {
    const html = renderToStaticMarkup(await ExplorePage({ searchParams: Promise.resolve({ q }) }));
    expect(html).toContain('href="/contact"');
    expect(html.includes('data-traffic="publish"')).toBe(!q);
  }
});
