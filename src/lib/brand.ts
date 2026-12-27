import type { Metadata } from "next";

export const BRAND_NAME = "SeekerHub";
export const BRAND_MARK_PATH = "/brand/seekerhub-mark.png";
export const BRAND_ICON_PATH = "/brand/seekerhub-icon.png";

export const BRAND_ICONS = {
  // Next adds app/favicon.ico first as the theme-independent fallback.
  icon: [16, 32].flatMap((size) => [
    { url: `/brand/favicon-black-${size}.png`, sizes: `${size}x${size}`, type: "image/png", media: "(prefers-color-scheme: light)" },
    { url: `/brand/favicon-white-${size}.png`, sizes: `${size}x${size}`, type: "image/png", media: "(prefers-color-scheme: dark)" },
  ]),
  apple: [{ url: "/brand/apple-touch-icon.png?v=2", sizes: "180x180", type: "image/png" }],
} satisfies NonNullable<Metadata["icons"]>;

export function getWalletAppIdentity(appOrigin: string) {
  return { name: BRAND_NAME, uri: appOrigin, icon: BRAND_ICON_PATH };
}
