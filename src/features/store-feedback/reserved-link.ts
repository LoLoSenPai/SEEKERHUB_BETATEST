import { createHash } from "node:crypto";

// Permanent URL contract: use the immutable project ID as a seed before a
// StoreLink exists. Keep the v4 shape required by Dapport. Not an access token.
export function reservedLiveId(projectId: string) {
  const bytes = createHash("sha256").update("seekerhub:store-feedback:v1:" + projectId).digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex", 0, 16);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
