import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getServerEnv } from "@/src/lib/env";

// A chat client may retain the image URL. It must not be a claim token or
// authorize any other image, even after the publisher replaces the banner.
function signature(inviteId: string, mediaId: string) {
  return createHmac("sha256", getServerEnv().BETTER_AUTH_SECRET)
    .update(`invite-artwork:v1:${inviteId}:${mediaId}`).digest("base64url");
}

export function inviteImagePath(inviteId: string, mediaId: string) {
  return `/api/invite-images/${inviteId}.${mediaId}.${signature(inviteId, mediaId)}.jpg`;
}

export function verifyInviteImageKey(key: string) {
  const match = /^([\w-]{1,128})\.([\w-]{1,128})\.([\w-]{43})\.jpg$/.exec(key);
  if (!match) return null;
  const [, inviteId, mediaId, mac] = match;
  if (!timingSafeEqual(Buffer.from(mac), Buffer.from(signature(inviteId, mediaId)))) return null;
  return { inviteId, mediaId };
}
