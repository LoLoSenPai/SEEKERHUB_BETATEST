import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import Home, { generateMetadata } from "@/app/page";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { BrandIcon } from "./brand-icon";
import { BRAND_MARK_PATH } from "@/src/lib/brand";

vi.mock("@/src/lib/session", () => ({ getSession: async () => null }));
vi.mock("@/src/lib/env", () => ({ getClientEnv: () => ({ NEXT_PUBLIC_APP_URL: "https://hub.example.test/" }) }));
vi.mock("@/src/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("@/src/components/layout/account-menu", () => ({ AccountMenu: () => null }));
vi.mock("@/src/components/layout/workspace-switcher", () => ({ WorkspaceSwitcher: () => null }));

describe("brand surfaces", () => {
  it("uses a shared decorative icon with stable square dimensions", () => {
    expect(BrandIcon({ size: 28 }).props).toMatchObject({ src: BRAND_MARK_PATH, alt: "", "aria-hidden": "true", width: 28, height: 28 });
  });

  it("shows a sample build and starts publishing without an intermediate role choice", async () => {
    const markup = renderToStaticMarkup(await Home());
    expect(markup).toContain(encodeURIComponent(BRAND_MARK_PATH));
    expect(markup).not.toContain("lucide-square");
    expect(markup).not.toMatch(/class="home-art-mark">S/);
    expect(markup).toContain("Aster Trails");
    expect(markup).toContain("Try the demo");
    expect(markup).toContain("For Solana developers");
    expect(markup).toContain("Example beta");
    for (const label of ["Open bugs", "To retest", "Confirmed"]) expect(markup).toContain(label);
    const header = markup.match(/<header[^>]*>.*?<\/header>/s)?.[0];
    expect(header).toMatch(process.env.PUBLIC_BETAS_ENABLED === "true"
      ? /href="\/explore"[^>]*>Explore<\/a>/ : /href="\/tester"[^>]*>My betas<\/a>/);
    expect(header?.match(/href="\/sign-in/g)).toHaveLength(1);
    expect(markup).toContain('href="/sign-in?returnTo=%2Fbuilder"');
    expect(markup.match(/<h1\b/g)).toHaveLength(1);
  });

  it("uses the same absolute local illustration for home OG and Twitter", async () => {
    const metadata = generateMetadata();
    const image = {
      url: "https://hub.example.test/images/seekerhub-home.jpg",
      width: 1200, height: 630, type: "image/jpeg", alt: expect.stringContaining("SeekerHub"),
    };
    expect(metadata.openGraph).toMatchObject({ url: "https://hub.example.test/", images: [image] });
    expect(metadata.twitter).toMatchObject({ card: "summary_large_image", images: [image] });
    const asset = await sharp("public" + new URL(image.url).pathname).metadata();
    expect(asset).toMatchObject({ width: image.width, height: image.height, format: "jpeg" });
  });

  it.each(["builder", "tester"] as const)("uses the asset in both desktop and mobile %s workspace headers", (kind) => {
    const markup = renderToStaticMarkup(DashboardFrame({ kind, currentPath: kind === "builder" ? "/builder" : "/tester", title: "Apps", subtitle: "", children: "Content" }));
    expect(markup).not.toContain("lucide-square");
    expect(markup).toContain(encodeURIComponent(BRAND_MARK_PATH));
    expect(markup.match(/alt=""/g)).toHaveLength(2);
    expect(markup.match(/href="\/dashboard"/g)).toHaveLength(2);
  });
});
