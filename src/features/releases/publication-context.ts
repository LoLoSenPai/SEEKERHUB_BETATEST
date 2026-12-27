import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { releaseInvitationSchema } from "@/src/lib/validation";
import { copyPolicy, type AppWideCounts, type PreviousRelease } from "./release-wizard";

export async function previousRelease(db: Prisma.TransactionClient, projectId: string): Promise<PreviousRelease | null> {
  const last = await db.release.findFirst({
    where: { projectId, deletedAt: null, status: "PUBLISHED" },
    orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
    select: {
      versionName: true,
      betaListing: { select: { withdrawnAt: true } },
      accessPolicy: {
        select: {
          requireInviteAcceptance: true, testerGroupId: true, requireLinkedWallet: true,
          requireVerifiedSeeker: true, requireSolanaMobile: true, allowPreviousReleases: true,
          walletEntries: { select: { address: true } },
        },
      },
    },
  });
  if (!last) return null;
  // An open listing's invite-free rules are not a reusable private audience.
  return { version: last.versionName, policy: (!last.betaListing || last.betaListing.withdrawnAt) && last.accessPolicy ? copyPolicy(last.accessPolicy) : null };
}

export async function appWideCounts(db: Prisma.TransactionClient, projectId: string): Promise<AppWideCounts> {
  // Closing a link does not revoke a place. A removed source group invalidates
  // only its own grants; another app-wide grant may still cover the same user.
  const granted = { grantedAt: { not: null }, revokedAt: null, inviteLink: { projectId, releaseId: null } };
  const testers = await db.user.findMany({
    where: {
      inviteClaims: { some: granted },
      testerAccesses: { none: { projectId, revokedAt: { not: null } } },
    },
    select: {
      inviteClaims: { where: granted, select: { inviteLink: { select: { testerGroupId: true } } } },
      testerMemberships: { where: { projectId }, select: { testerGroupId: true, revokedAt: true } },
    },
  });
  let total = 0;
  const groups = new Map<string, number>();
  for (const { inviteClaims, testerMemberships } of testers) {
    const removed = new Set(testerMemberships.filter(m => m.revokedAt).map(m => m.testerGroupId));
    if (!inviteClaims.some(({ inviteLink }) => !inviteLink.testerGroupId || !removed.has(inviteLink.testerGroupId))) continue;
    total++;
    for (const { testerGroupId, revokedAt } of testerMemberships) {
      if (testerGroupId && !revokedAt) groups.set(testerGroupId, (groups.get(testerGroupId) ?? 0) + 1);
    }
  }
  return { total, byGroup: Object.fromEntries(groups) };
}

const savedInvitation = z.object({
  scope: z.string(), maxUses: z.number().nullable(), expiresAt: z.string().nullable(),
  testerGroupId: z.string().nullable(),
});

export function readInvitationDraft(value: unknown) {
  if (value == null) return null;
  const saved = savedInvitation.safeParse(value);
  if (!saved.success) return null;
  const parsed = releaseInvitationSchema.safeParse(value);
  if (!parsed.success || (parsed.data.beta && saved.data.testerGroupId !== null)) return null;
  return { invitation: parsed.data, testerGroupId: saved.data.testerGroupId };
}
