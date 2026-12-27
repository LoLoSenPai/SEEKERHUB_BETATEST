import type { Prisma } from "@prisma/client";
import { withAccessTransaction } from "@/src/lib/access-transaction";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { hashInviteToken } from "@/src/lib/invite";
import { privateRelease } from "@/src/features/betas/policy";

const linkRelations = {
  project: { select: { deletedAt: true, betaSuspendedAt: true } },
  testerGroup: { select: { projectId: true } },
  release: { select: { projectId: true, deletedAt: true, status: true, betaListing: { select: { withdrawnAt: true } } } },
} as const;

type Link = Prisma.InviteLinkGetPayload<{ include: typeof linkRelations }>;
type Claim = { id: string; grantedAt: Date | null; revokedAt: Date | null };

function unavailable() {
  return new AppError("This invitation is unavailable.", 404, "INVITE_NOT_FOUND");
}

async function allocate(
  tx: Prisma.TransactionClient,
  userId: string,
  invite: Link,
  existing: Claim | null,
  accepting: boolean,
) {
  if (invite.project.deletedAt || invite.project.betaSuspendedAt || (invite.release?.betaListing && !invite.release.betaListing.withdrawnAt) ||
    (invite.testerGroupId && invite.testerGroup?.projectId !== invite.projectId) ||
    (invite.releaseId && (invite.release?.projectId !== invite.projectId ||
      invite.release.deletedAt || invite.release.status !== "PUBLISHED"))) throw unavailable();

  if (invite.revokedAt) throw new AppError("Invite revoked.", 410, "INVITE_REVOKED");
  if (invite.expiresAt && invite.expiresAt <= new Date()) {
    throw new AppError("Invite expired.", 410, "INVITE_EXPIRED");
  }
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: {
      wallets: { select: { address: true, seekerGenesisVerificationExpiresAt: true } },
      testerAccesses: { where: { projectId: invite.projectId }, select: { revokedAt: true } },
      testerMemberships: { where: { projectId: invite.projectId }, select: { testerGroupId: true, revokedAt: true } },
    },
  });
  if (!user || user.testerAccesses.some((access) => access.revokedAt)) {
    throw new AppError("Your tester access to this project was revoked.", 403, "TESTER_REVOKED");
  }
  const membership = invite.testerGroupId
    ? user.testerMemberships.find((entry) => entry.testerGroupId === invite.testerGroupId)
    : undefined;
  if (membership?.revokedAt || existing?.revokedAt) {
    throw new AppError("This invitation is unavailable for this account.", 403, "INVITE_ACCESS_REVOKED");
  }
  if (existing?.grantedAt) return "granted" as const;

  // A grant occupies its place permanently, including after tester removal.
  if (invite.maxUses !== null) {
    const occupied = await tx.inviteClaim.count({ where: { inviteLinkId: invite.id, grantedAt: { not: null } } });
    if (occupied >= invite.maxUses) {
      throw new AppError("This invitation is full. No new tester places are available.", 409, "INVITE_FULL");
    }
  }

  const releases = await tx.release.findMany({
    where: { projectId: invite.projectId, id: invite.releaseId ?? undefined, status: "PUBLISHED", deletedAt: null, ...privateRelease },
    include: { accessPolicy: { include: { walletEntries: true } } },
  });
  if (accepting && !user.testerAccesses.length) {
    await tx.testerAccess.create({ data: { projectId: invite.projectId, userId } });
  }
  const claim = existing ?? await tx.inviteClaim.create({ data: { inviteLinkId: invite.id, userId } });
  const grantedAt = new Date();
  if (invite.expiresAt && invite.expiresAt <= grantedAt) {
    throw new AppError("Invite expired.", 410, "INVITE_EXPIRED");
  }
  const eligible = releases.some(({ accessPolicy: policy }) => {
    if (!policy) return false;
    if (policy.testerGroupId && policy.testerGroupId !== invite.testerGroupId &&
      !user.testerMemberships.some((entry) => entry.testerGroupId === policy.testerGroupId && !entry.revokedAt)) return false;
    if (policy.requireLinkedWallet && !user.wallets.length) return false;
    if (policy.walletEntries.length && !user.wallets.some((wallet) =>
      policy.walletEntries.some((entry) => entry.address === wallet.address))) return false;
    return !policy.requireVerifiedSeeker || user.wallets.some((wallet) =>
      wallet.seekerGenesisVerificationExpiresAt && wallet.seekerGenesisVerificationExpiresAt > grantedAt);
  });
  if (!eligible) return "pending" as const;

  await tx.inviteClaim.update({ where: { id: claim.id }, data: { grantedAt } });
  if (invite.testerGroupId && !membership) {
    await tx.testerMembership.create({
      data: { projectId: invite.projectId, testerGroupId: invite.testerGroupId, userId, source: "INVITE_LINK", inviteLinkId: invite.id },
    });
  }
  return "granted" as const;
}

export async function claimInvite(token: string, userId: string) {
  const tokenHash = hashInviteToken(token);
  return withAccessTransaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "InviteLink" WHERE "tokenHash" = ${tokenHash} FOR UPDATE`;
    const invite = await tx.inviteLink.findUnique({ where: { tokenHash }, include: linkRelations });
    if (!invite) throw unavailable();
    const claim = await tx.inviteClaim.findUnique({
      where: { inviteLinkId_userId: { inviteLinkId: invite.id, userId } },
    });
    const status = await allocate(tx, userId, invite, claim, true);
    return { status, redirectTo: invite.releaseId ? `/tester/releases/${invite.releaseId}` : "/tester" };
  });
}

export async function reconcilePendingInviteGrants(userId: string, projectId?: string) {
  const claims = await prisma.inviteClaim.findMany({
    where: { userId, grantedAt: null, revokedAt: null, inviteLink: { projectId } },
    select: { id: true, inviteLinkId: true },
  });

  for (const claim of claims) {
    try {
      await withAccessTransaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "InviteLink" WHERE "id" = ${claim.inviteLinkId} FOR UPDATE`;
        const fresh = await tx.inviteClaim.findUnique({
          where: { id: claim.id },
          include: { inviteLink: { include: linkRelations } },
        });
        if (!fresh || fresh.userId !== userId || fresh.grantedAt || fresh.revokedAt ||
          fresh.inviteLinkId !== claim.inviteLinkId || (projectId && fresh.inviteLink.projectId !== projectId)) return;
        await allocate(tx, userId, fresh.inviteLink, fresh, false);
      });
    } catch (error) {
      // A closed or exhausted invitation must not block other pending grants.
      if (!(error instanceof AppError)) throw error;
    }
  }
}
