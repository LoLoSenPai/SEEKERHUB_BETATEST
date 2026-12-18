import type { AccessPolicy, InviteLink, Release } from "@prisma/client";
import { buildInviteShareUrl, decryptInviteToken } from "@/src/lib/invite";
import { getClientEnv } from "@/src/lib/env";

type ShareRelease = Pick<Release, "id" | "projectId" | "status" | "deletedAt"> & {
  accessPolicy: Pick<AccessPolicy, "testerGroupId" | "requireInviteAcceptance"> & { allowPreviousReleases?: boolean } | null;
};

type ShareInvite = Pick<InviteLink, "id" | "label" | "projectId" | "releaseId" | "testerGroupId" |
  "expiresAt" | "revokedAt" | "maxUses" | "tokenCiphertext"> & {
    _count: { inviteClaims: number };
  };

// Revocation stops access, but doesn't free a previously granted place.
export const shareInviteSelect = {
  id: true, label: true, projectId: true, releaseId: true, testerGroupId: true,
  expiresAt: true, revokedAt: true, maxUses: true, tokenCiphertext: true,
  _count: { select: { inviteClaims: { where: { grantedAt: { not: null } } } } },
} as const;

export function inviteStatus(invite: ShareInvite, releases: ShareRelease[], now: Date) {
  if (invite.revokedAt) return "revoked";
  if (invite.expiresAt && invite.expiresAt <= now) return "expired";
  if (invite.maxUses !== null && invite._count.inviteClaims >= invite.maxUses) return "full";
  const matches = releases.some(release =>
    release.projectId === invite.projectId && release.status === "PUBLISHED" && !release.deletedAt &&
    (!invite.releaseId || invite.releaseId === release.id) && release.accessPolicy &&
    (!release.accessPolicy.testerGroupId || release.accessPolicy.testerGroupId === invite.testerGroupId));
  return matches ? "active" : "no matching build";
}

export function inviteUrl(invite: ShareInvite) {
  if (!invite.tokenCiphertext) return null;
  try {
    return buildInviteShareUrl(decryptInviteToken(invite.tokenCiphertext), getClientEnv().NEXT_PUBLIC_APP_URL);
  } catch {
    // Older links may refer to a retired encryption key.
    return null;
  }
}

export function releaseSharing(release: ShareRelease | undefined, invites: ShareInvite[], requestedId?: string, now = new Date()) {
  if (!release || release.deletedAt || release.status !== "PUBLISHED" || !release.accessPolicy) return { kind: "unavailable" } as const;
  if (!release.accessPolicy.requireInviteAcceptance) {
    return { kind: "direct", url: new URL(`/tester/releases/${release.id}`, getClientEnv().NEXT_PUBLIC_APP_URL).href } as const;
  }
  // Prefer the narrowest scope. Never silently substitute a broader link for a chosen campaign.
  const candidates = invites.filter(invite =>
    (!requestedId || invite.id === requestedId) && inviteStatus(invite, [release], now) === "active" &&
    (requestedId || invite.testerGroupId === release.accessPolicy?.testerGroupId));
  for (const invite of candidates.sort((a, b) => Number(!a.releaseId) - Number(!b.releaseId))) {
    const url = inviteUrl(invite);
    if (url) return {
      kind: "invite", url, label: invite.label, appWide: !invite.releaseId,
      scope: !invite.releaseId ? "App-wide, including future eligible builds" :
        release.accessPolicy.allowPreviousReleases ? "This version and eligible older builds" : "This version only",
      remaining: invite.maxUses === null ? null : invite.maxUses - invite._count.inviteClaims,
      expiresAt: invite.expiresAt,
    } as const;
  }
  return { kind: "needs-link" } as const;
}
