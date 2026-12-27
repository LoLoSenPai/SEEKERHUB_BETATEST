import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const source = fileURLToPath(new URL("../assets/brand/seekerhub-icon-source.png", import.meta.url));
const publicDirectory = new URL("../public/brand/", import.meta.url);
const metadata = await sharp(source).metadata();
if (!metadata.width || metadata.width !== metadata.height) throw new Error("The brand source must be square.");
await mkdir(publicDirectory, { recursive: true });

// The original blue tile has very little red. Keep the transition to white
// as partial coverage so the diagonal bridge retains its antialiasing.
const mask = await sharp(source).extractChannel("red").linear(255 / 200, -51).png().toBuffer();
const tabMask = await sharp(mask)
  .trim({ background: "black", threshold: 1 })
  .resize(448, 448, { fit: "contain" })
  .extend(32)
  .toColourspace("b-w")
  .png().toBuffer();

function mark(alpha, background, size = 512) {
  return sharp({ create: { width: size, height: size, channels: 3, background } })
    .joinChannel(alpha).png().toBuffer();
}

// ICO has no theme selector. Erode the black margin to outline the white mark.
const outline = await sharp(tabMask).erode(26).toColourspace("b-w").png().toBuffer();
const fallback = await sharp(await mark(outline, "black"))
  .composite([{ input: await mark(tabMask, "white") }]).png().toBuffer();

// Keep the original safe area on opaque wallet and home-screen tiles.
const tileMask = await sharp(mask).resize(512).toColourspace("b-w").png().toBuffer();
const tile = await sharp(Buffer.from([
  5, 10, 16,   7, 27, 38,
  6, 40, 51,   5, 87, 94,
]), { raw: { width: 2, height: 2, channels: 3 } })
  .resize(512, 512, { kernel: "linear" })
  .composite([{ input: await mark(tileMask, "white") }])
  .png().toBuffer();

for (const size of [16, 32]) {
  const alpha = await sharp(tabMask).resize(size).toColourspace("b-w").png().toBuffer();
  for (const color of ["black", "white"]) {
    const name = `favicon-${color}-${size}.png`;
    const bytes = await mark(alpha, color, size);
    await writeFile(new URL(name, publicDirectory), bytes);
    console.log(`${name}: ${size}x${size}, ${bytes.length} bytes`);
  }
}

function png(image, size) {
  return sharp(image).resize(size, size).ensureAlpha().png({ compressionLevel: 9 }).toBuffer();
}

for (const [name, image, size] of [
  ["seekerhub-mark.png", await mark(tabMask, "black"), 128],
  ["seekerhub-icon.png", tile, 512],
  ["apple-touch-icon.png", tile, 180],
  ["favicon-32.png", fallback, 32],
]) {
  const bytes = await png(image, size);
  await writeFile(new URL(name, publicDirectory), bytes);
  console.log(`${name}: ${size}x${size}, ${bytes.length} bytes`);
}

// Next's ICO decoder requires RGBA PNG frames, including for opaque artwork.
// Include small tab sizes and a high-DPI frame.
const sizes = [16, 32, 48, 256];
const header = Buffer.alloc(6 + sizes.length * 16);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
const frames = [];
let offset = header.length;
for (const [index, size] of sizes.entries()) {
  const frame = await png(fallback, size);
  const entry = 6 + index * 16;
  header[entry] = size === 256 ? 0 : size;
  header[entry + 1] = size === 256 ? 0 : size;
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(frame.length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  frames.push(frame);
  offset += frame.length;
}
await writeFile(new URL("../app/favicon.ico", import.meta.url), Buffer.concat([header, ...frames]));
console.log(`favicon.ico: ${sizes.join(", ")}px frames, ${offset} bytes`);
