import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { BRAND_ICONS, BRAND_MARK_PATH } from "./brand";

async function checkTabMark(image: string | Buffer, size: number) {
  const { data, info } = await sharp(image).raw().toBuffer({ resolveWithObject: true });
  expect(info).toMatchObject({ width: size, height: size, channels: 4 });
  const alpha = (x: number, y: number) => data[(y * size + x) * 4 + 3];
  // Empty quadrants, not just transparent corners on a rounded tile.
  expect(alpha(size / 4, size * 3 / 4)).toBe(0);
  expect(alpha(size * 3 / 4, size / 4)).toBe(0);
  for (let i = size / 4; i <= size * 3 / 4; i++) {
    expect(alpha(i, i)).toBeGreaterThan(230);
  }
  return data;
}

describe("packaged brand images", () => {
  it("uses a transparent wordmark symbol independent of the wallet tile", async () => {
    await checkTabMark(resolve("public", BRAND_MARK_PATH.slice(1)), 128);
  });

  it.each([["seekerhub-icon.png", 512], ["apple-touch-icon.png", 180]] as const)("keeps %s opaque", async (name, size) => {
    const image = sharp(resolve("public/brand", name));
    expect(await image.metadata()).toMatchObject({ format: "png", width: size, height: size, hasAlpha: true });
    expect((await image.stats()).isOpaque).toBe(true);
  });

  it.each(BRAND_ICONS.icon)("serves a connected, transparent monochrome mark at $url", async ({ url, sizes, media }) => {
    const size = parseInt(sizes, 10);
    const path = resolve("public", url.slice(1));
    expect((await sharp(path).metadata()).format).toBe("png");
    const pixels = await checkTabMark(path, size);
    const color = media === "(prefers-color-scheme: dark)" ? 255 : 0;
    expect(pixels.every((value, i) => i % 4 === 3 || value === color)).toBe(true);
  });

  it("has valid ICO offsets and decodable frames at every tab size", async () => {
    const ico = await readFile(resolve("app/favicon.ico"));
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(4);
    let offset = 6 + 4 * 16;
    for (const [index, size] of [16, 32, 48, 256].entries()) {
      const entry = 6 + index * 16;
      expect(ico[entry] || 256).toBe(size);
      expect(ico[entry + 1] || 256).toBe(size);
      expect(ico.readUInt32LE(entry + 12)).toBe(offset);
      const length = ico.readUInt32LE(entry + 8);
      const frame = ico.subarray(offset, offset + length);
      expect(await sharp(frame).metadata()).toMatchObject({ format: "png", width: size, height: size, hasAlpha: true });
      await checkTabMark(frame, size);
      if (size === 32) expect(frame.equals(await readFile(resolve("public/brand/favicon-32.png")))).toBe(true);
      offset += length;
    }
    expect(offset).toBe(ico.length);
  });
});
