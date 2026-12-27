import { describe, expect, it, vi } from "vitest";
import { metadata } from "@/app/layout";
import { BRAND_ICONS, BRAND_NAME } from "./brand";

vi.mock("next/font/google", () => ({
  DM_Sans: () => ({ variable: "font-body" }),
  Manrope: () => ({ variable: "font-display" }),
}));
vi.mock("@/app/providers", () => ({ Providers: () => null }));

describe("root brand metadata", () => {
  it("keeps the application identity and description", () => {
    expect(metadata.title).toBe(BRAND_NAME);
    expect(metadata.applicationName).toBe(BRAND_NAME);
    expect(metadata.description).toBe("Share Android APKs, test new builds and verify fixes with the Solana Mobile community before launch.");
  });

  it("keeps the opaque Apple tile separate from the themed tab icons", () => {
    expect(metadata.icons).toEqual(BRAND_ICONS);
    expect(BRAND_ICONS.apple).toEqual([
      { url: "/brand/apple-touch-icon.png?v=2", sizes: "180x180", type: "image/png" },
    ]);
    expect(BRAND_ICONS.icon).toHaveLength(4);
  });

  it.each([["light", "black"], ["dark", "white"]])("uses fresh URLs for %s browser tabs", (theme, color) => {
    const icons = BRAND_ICONS.icon.filter(({ media }) => media === `(prefers-color-scheme: ${theme})`);
    expect(icons.map(({ url, sizes, type }) => [url, sizes, type])).toEqual([
      [`/brand/favicon-${color}-16.png`, "16x16", "image/png"],
      [`/brand/favicon-${color}-32.png`, "32x32", "image/png"],
    ]);
  });
});
