import { Prisma, type AccessPolicy, type Wallet } from "@prisma/client";
import { evaluateReleaseAccess } from "@/src/lib/access";
import { withAccessTransaction } from "@/src/lib/access-transaction";
import { AppError } from "@/src/lib/errors";
import { activeBetaRelease, availability, betaAccessSelect } from "./policy";
import { requireOpenBetas } from "./publication";

export function eligibleForBeta(
  policy: AccessPolicy & { walletEntries: { address: string }[] },
  wallets: Wallet[], projectId: string, revoked: boolean, now: Date,
) {
  return evaluateReleaseAccess({
    projectId, policy, wallets, releaseId: policy.releaseId, testerAccessRevoked: revoked,
    inviteClaims: [], testerMemberships: [], deviceProfile: null, now,
  });
}

export async function getBetaParticipant(tx: Prisma.TransactionClient, userId: string, projectId: string, releaseId: string) {
  return tx.user.findUnique({
    where: { id: userId },
    select: {
      wallets: true,
      testerAccesses: { where: { projectId }, select: { revokedAt: true } },
      betaEnrollments: { where: { releaseId, source: "OPEN" }, select: { releaseId: true } },
    },
  });
}

export async function joinBeta(listingId: string, userId: string) {
  requireOpenBetas();
  return withAccessTransaction(async tx => {
    // READ COMMITTED refreshes the snapshot *after* waiting on the listing.
    // Serializable would keep a stale count and exhaust retries during a rush.
    await tx.$queryRaw`SELECT id FROM "BetaListing" WHERE id = ${listingId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const listing = await tx.betaListing.findFirst({
      where: { id: listingId, review: "APPROVED", release: activeBetaRelease },
      select: {
        ...betaAccessSelect,
        release: { select: {
          id: true, projectId: true, accessPolicy: { include: { walletEntries: true } },
          _count: { select: { enrollments: true } },
        } },
      },
    });
    if (!listing?.release.accessPolicy) throw new AppError("This beta is unavailable.", 404, "NOT_FOUND");
    const { id: releaseId, projectId, _count } = listing.release;
    const tester = await getBetaParticipant(tx, userId, projectId, releaseId);
    if (!tester) throw new AppError("Sign in again before joining.", 401, "AUTH_REQUIRED");
    if (tester.testerAccesses.some(row => row.revokedAt)) {
      throw new AppError("Your access to this app was revoked.", 403, "TESTER_REVOKED");
    }
    const redirectTo = "/tester/releases/" + releaseId;
    if (tester.betaEnrollments.length) return { joined: false, redirectTo };

    const now = new Date();
    const seats = availability(listing, _count.enrollments, now);
    if (seats === "closed") throw new AppError("This beta has closed to new testers.", 409, "BETA_CLOSED");
    if (seats === "full") throw new AppError("All places have been taken.", 409, "BETA_FULL");
    const decision = eligibleForBeta(listing.release.accessPolicy, tester.wallets, projectId, false, now);
    const reason = decision.reasons.find(item => item.blocking);
    if (reason) throw new AppError(reason.message, 403, reason.code);
    if (!decision.canDownload) throw new AppError("You cannot join this beta.", 403, "BETA_RESTRICTED");

    if (!tester.testerAccesses.length) await tx.testerAccess.create({ data: { projectId, userId } });
    await tx.betaEnrollment.create({ data: { releaseId, userId, source: "OPEN" } });
    return { joined: true, redirectTo };
  }, Prisma.TransactionIsolationLevel.ReadCommitted);
}
