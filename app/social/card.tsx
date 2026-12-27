import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import sharp from "sharp";
import { BRAND_MARK_PATH, BRAND_NAME } from "@/src/lib/brand";
import { publicCardSize } from "@/src/lib/public-share";

const cyan = "#73eef1";
const white = "#f5f9fe";

// ImageResponse renders inline assets, not browser-optimized Next images.
/* eslint-disable @next/next/no-img-element */
export async function renderCard(page: "home" | "explore") {
  const explore = page === "explore";
  const [mark, art] = await Promise.all([
    readFile(join(process.cwd(), "public", BRAND_MARK_PATH)),
    // The OG rasterizer silently omits inline WebP. Only change the encoding in memory.
    sharp(join(process.cwd(), "public/images", explore ? "explore.webp" : "build-horizon.webp")).png().toBuffer(),
  ]);
  return new ImageResponse(
    <div style={{
      ...publicCardSize, display: "flex", flexDirection: "column", padding: "52px 68px",
      backgroundColor: "#06080c", color: white, overflow: "hidden",
      ...(explore && { backgroundImage: "radial-gradient(circle at 78% 88%, #026b77, #05242e 28%, #06080c 58%)" }),
    }}>
      <img alt="" src={`data:image/png;base64,${art.toString("base64")}`}
        width={explore ? 1104 : 2520} height={explore ? 309 : 630}
        style={{ position: "absolute", bottom: 0, left: explore ? 394 : -611 }} />
      <div style={{
        position: "absolute", top: 0, left: 0, ...publicCardSize,
        backgroundImage: "linear-gradient(90deg, #06080c 0%, rgba(6,8,12,0.98) 41%, rgba(6,8,12,0) 59%)",
      }} />
      <div style={{ display: "flex", alignItems: "center" }}>
        <div style={{ display: "flex", padding: 5, borderRadius: 16, backgroundColor: cyan }}>
          <img alt="" width={54} height={54} src={`data:image/png;base64,${mark.toString("base64")}`} />
        </div>
        <span style={{ marginLeft: 16, fontSize: 42, letterSpacing: -1, WebkitTextStroke: `1.5px ${white}` }}>{BRAND_NAME}</span>
        <div style={{ flexGrow: 1, height: 1, margin: "0 32px", backgroundColor: "#31444d" }} />
        <span style={{ fontSize: 26, color: "#c5d5df" }}>For the Solana Mobile community</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", marginTop: 76, fontSize: 92, lineHeight: 1.07, letterSpacing: -2 }}>
        <span style={{ WebkitTextStroke: `3px ${white}` }}>{explore ? "Explore public" : "Public & private"}</span>
        <span style={{ color: cyan, WebkitTextStroke: `3px ${cyan}` }}>Android betas.</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", marginTop: 44, fontSize: 35, letterSpacing: -0.8, lineHeight: 1.35 }}>
        <span>{explore ? "Try new apps and games." : "Get feedback on every build."}</span>
        <span>{explore ? "Send feedback. Retest fixes." : "Retest fixes before launch."}</span>
      </div>
    </div>,
    publicCardSize,
  );
}
