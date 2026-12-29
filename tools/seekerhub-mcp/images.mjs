import { PublicError } from "./api.mjs";

export const MAX_IMAGE = 3 * 1024 * 1024;

export function imageType(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "image/jpeg";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
}

export function screenshot({ data, mimeType }) {
  const bytes = typeof data === "string" && data.length <= MAX_IMAGE * 4 / 3
    ? Buffer.from(data, "base64") : null;
  if (!bytes || !mimeType || imageType(bytes) !== mimeType || bytes.toString("base64") !== data) {
    throw new PublicError("INVALID_SCREENSHOT", "Capture invalide ou trop volumineuse.");
  }
  return { type: "image", data, mimeType };
}
