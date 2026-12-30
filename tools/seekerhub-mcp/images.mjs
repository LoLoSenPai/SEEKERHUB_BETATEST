import { PublicError } from "./api.mjs";

export const MAX_IMAGE = 3 * 1024 * 1024;

export function imageType(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "image/jpeg";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
}

// Match the site's normalized Store screenshots. The site handles full image decoding.
function staticWebp(bytes) {
  if (bytes.readUInt32LE(4) !== bytes.length - 8) return false;
  const validSize = (w, h) => w > 0 && h > 0 && w <= 1280 && h <= 1280;
  let frame = false;
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length) return false;
    const tag = bytes.toString("latin1", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    offset = start + size + (size % 2);
    if (offset > bytes.length || tag === "ANIM" || tag === "ANMF") return false;
    if (tag === "VP8X") {
      if (start !== 20 || size !== 10 || (bytes[start] & 2) ||
          !validSize(bytes.readUIntLE(start + 4, 3) + 1, bytes.readUIntLE(start + 7, 3) + 1)) return false;
    } else if (tag === "VP8L") {
      if (frame || size <= 5 || bytes[start] !== 0x2f) return false;
      const bits = bytes.readUInt32LE(start + 1);
      if (!validSize((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)) return false;
      frame = true;
    } else if (tag === "VP8 ") {
      if (frame || size <= 10 || bytes.readUIntBE(start + 3, 3) !== 0x9d012a ||
          !validSize(bytes.readUInt16LE(start + 6) & 0x3fff, bytes.readUInt16LE(start + 8) & 0x3fff)) return false;
      frame = true;
    }
  }
  return frame;
}

export function screenshot({ data, mimeType }, store = false) {
  const limit = store ? 160 * 1024 : MAX_IMAGE;
  const bytes = typeof data === "string" && data.length <= Math.ceil(limit / 3) * 4
    ? Buffer.from(data, "base64") : null;
  if (!bytes || bytes.length > limit || !mimeType || imageType(bytes) !== mimeType || bytes.toString("base64") !== data ||
      (store && (mimeType !== "image/webp" || !staticWebp(bytes)))) {
    throw new PublicError("INVALID_SCREENSHOT", "Invalid or oversized screenshot.");
  }
  return { type: "image", data, mimeType };
}
