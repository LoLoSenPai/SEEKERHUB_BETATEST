import { describe, expect, it, vi } from "vitest";
import { metadata } from "@/app/layout";
import { BRAND_ICON_PATH, BRAND_NAME } from "./brand";

vi.mock("next/font/google", () => ({
  DM_Sans: () => ({ variable: "font-body" }),
  Outfit: () => ({ variable: "font-display" }),
  IBM_Plex_Mono: () => ({ variable: "font-plex-mono" }),
}));
vi.mock("@/app/providers", () => ({ Providers: () => null }));

describe("root brand metadata", () => {
  it("keeps the application identity and description", () => {
    expect(metadata.title).toBe(BRAND_NAME);
    expect(metadata.applicationName).toBe(BRAND_NAME);
    expect(metadata.description).toBe("Share Android APKs, test new builds and verify fixes with the Solana Mobile community before launch.");
  });

  it("declares the packaged PNG and Apple icons with explicit sizes", () => {
    expect(metadata.icons).toEqual({
      icon: [
        { url: "/brand/favicon-32.png", sizes: "32x32", type: "image/png" },
        { url: BRAND_ICON_PATH, sizes: "512x512", type: "image/png" },
      ],
      apple: [{ url: "/brand/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    });
  });
});
