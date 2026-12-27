import type { AccessPolicy, DeviceProfile, TesterMembership, Wallet } from "@prisma/client";

export type AccessReasonCode =
  | "BETA_JOIN_REQUIRED"
  | "BETA_UNAVAILABLE"
  | "TESTER_REVOKED"
  | "INVITE_REQUIRED"
  | "INVITE_PENDING_ELIGIBILITY"
  | "INVITE_FULL"
  | "GROUP_REQUIRED"
  | "WALLET_REQUIRED"
  | "WALLET_NOT_ALLOWLISTED"
  | "SGT_VERIFICATION_REQUIRED"
  | "SGT_VERIFICATION_EXPIRED"
  | "SOLANA_MOBILE_ADVISORY";

export type AccessReason = {
  code: AccessReasonCode;
  message: string;
  blocking: boolean;
};

type EvaluateReleaseAccessInput = {
  policy: AccessPolicy & { walletEntries: { address: string }[] };
  testerMemberships: TesterMembership[];
  inviteClaims: Array<{
    grantedAt?: Date | null;
    revokedAt?: Date | null;
    inviteLink: {
      projectId: string;
      testerGroupId?: string | null;
      releaseId: string | null;
      maxUses?: number | null;
      _count?: { inviteClaims: number };
      revokedAt?: Date | null;
      expiresAt?: Date | null;
      release?: {
        publishedAt: Date;
        accessPolicy: { allowPreviousReleases: boolean } | null;
      } | null;
    };
  }>;
  wallets: Wallet[];
  deviceProfile: DeviceProfile | null;
  releaseId: string;
  projectId: string;
  releasePublishedAt?: Date;
  testerAccessRevoked?: boolean;
  personalRetest?: boolean;
  openBeta?: "unavailable" | "join" | "joined" | { gate: "join" | "unavailable"; privateGrantsUntil: Date };
  now?: Date;
};

export type AccessDecision = {
  canViewMetadata: boolean;
  canDownload: boolean;
  canSubmitFeedback: boolean;
  reasons: AccessReason[];
};

export function evaluateReleaseAccess(input: EvaluateReleaseAccessInput): AccessDecision {
  if (input.testerAccessRevoked) {
    return {
      canViewMetadata: false,
      canDownload: false,
      canSubmitFeedback: false,
      reasons: [{ code: "TESTER_REVOKED", message: "Your tester access to this project was revoked.", blocking: true }],
    };
  }

  const reasons: AccessReason[] = [];
  const { policy, testerMemberships, inviteClaims, wallets, deviceProfile, releaseId, projectId } = input;
  const now = input.now ?? new Date();
  const removedGroups = new Set(testerMemberships
    .filter((entry) => entry.projectId === projectId && entry.revokedAt)
    .map((entry) => entry.testerGroupId));
  const matchingClaims = inviteClaims.filter(
    (claim) => {
      if (claim.revokedAt || claim.inviteLink.projectId !== projectId) return false;
      if (claim.inviteLink.testerGroupId && removedGroups.has(claim.inviteLink.testerGroupId)) return false;
      if (!claim.grantedAt && (claim.inviteLink.revokedAt ||
        (claim.inviteLink.expiresAt && claim.inviteLink.expiresAt <= now))) return false;
      if (claim.inviteLink.releaseId === null || claim.inviteLink.releaseId === releaseId) return true;

      const sourceRelease = claim.inviteLink.release;
      return Boolean(
        claim.grantedAt &&
          sourceRelease?.accessPolicy?.allowPreviousReleases &&
          input.releasePublishedAt &&
          sourceRelease.publishedAt >= input.releasePublishedAt,
      );
    },
  );
  // A conversion preserves prior places, not pending claims or future app-wide grants.
  const beta = input.openBeta;
  const priorPlace = typeof beta === "object" && (input.personalRetest ||
    matchingClaims.some(claim => claim.grantedAt && claim.grantedAt <= beta.privateGrantsUntil));
  if (beta && beta !== "joined" && !priorPlace) {
    const join = (typeof beta === "object" ? beta.gate : beta) === "join";
    return {
      canViewMetadata: false, canDownload: false, canSubmitFeedback: false,
      reasons: [{
        code: join ? "BETA_JOIN_REQUIRED" : "BETA_UNAVAILABLE",
        message: join ? "Join this beta before opening the build." : "This beta is unavailable.", blocking: true,
      }],
    };
  }
  // A retest or enrollment replaces the invitation for this exact release only.
  const accepted = input.personalRetest || beta === "joined";
  const hasClaim = accepted || matchingClaims.length > 0;
  const hasGrantedClaim = accepted || matchingClaims.some((claim) => Boolean(claim.grantedAt));

  if (policy.requireInviteAcceptance && !hasClaim) {
    reasons.push({ code: "INVITE_REQUIRED", message: "Accept an invitation to access this release.", blocking: true });
  } else if (policy.requireInviteAcceptance && !hasGrantedClaim && matchingClaims.every(({ inviteLink }) =>
    inviteLink.maxUses != null && (inviteLink._count?.inviteClaims ?? 0) >= inviteLink.maxUses)) {
    return {
      canViewMetadata: true, canDownload: false, canSubmitFeedback: false,
      reasons: [{ code: "INVITE_FULL", message: "All places were taken before your access was confirmed. Ask the publisher for a new link.", blocking: true }],
    };
  } else if (policy.requireInviteAcceptance && !hasGrantedClaim) {
    reasons.push({
      code: "INVITE_PENDING_ELIGIBILITY",
      message: "Complete the release requirements to receive an available tester place.",
      blocking: true,
    });
  }

  if (policy.testerGroupId) {
    const inGroup = testerMemberships.some(
      (membership) => !membership.revokedAt && membership.projectId === projectId && membership.testerGroupId === policy.testerGroupId,
    );
    if (!inGroup) reasons.push({ code: "GROUP_REQUIRED", message: "This release is restricted to a tester group.", blocking: true });
  }

  if (policy.requireLinkedWallet && wallets.length === 0) {
    reasons.push({ code: "WALLET_REQUIRED", message: "Link a Solana wallet to continue.", blocking: true });
  }

  if (policy.walletEntries.length > 0) {
    const allowed = wallets.some((wallet) => policy.walletEntries.some((entry) => entry.address === wallet.address));
    if (!allowed) {
      reasons.push({ code: "WALLET_NOT_ALLOWLISTED", message: "Your linked wallet is not on this release allowlist.", blocking: true });
    }
  }

  if (policy.requireVerifiedSeeker) {
    const everVerified = wallets.some((wallet) => Boolean(wallet.seekerGenesisVerifiedAt));
    const currentlyVerified = wallets.some(
      (wallet) => wallet.seekerGenesisVerificationExpiresAt && wallet.seekerGenesisVerificationExpiresAt > now,
    );
    if (!currentlyVerified) {
      reasons.push({
        code: everVerified ? "SGT_VERIFICATION_EXPIRED" : "SGT_VERIFICATION_REQUIRED",
        message: everVerified
          ? "Your cached SGT ownership check needs a refresh. Check the linked wallet again."
          : "Verify Seeker Genesis Token ownership with a linked wallet.",
        blocking: true,
      });
    }
  }

  if (policy.requireSolanaMobile && !deviceProfile?.isSolanaMobileCapable) {
    reasons.push({
      code: "SOLANA_MOBILE_ADVISORY",
      message: "This build is intended for a Solana Mobile capable device.",
      blocking: false,
    });
  }

  const hasBlockingReason = reasons.some((reason) => reason.blocking);
  // A claimed invitation exposes requirements, not a download entitlement.
  const canViewMetadata = policy.requireInviteAcceptance ? hasClaim && !(policy.testerGroupId && removedGroups.has(policy.testerGroupId)) : !reasons.some(
    (reason) => reason.code === "WALLET_NOT_ALLOWLISTED" || reason.code === "GROUP_REQUIRED",
  );

  return {
    canViewMetadata,
    canDownload: canViewMetadata && !hasBlockingReason,
    canSubmitFeedback: canViewMetadata && !hasBlockingReason,
    reasons,
  };
}

type AudiencePolicy = {
  requireInviteAcceptance?: boolean;
  testerGroupId?: string | null;
  requireLinkedWallet?: boolean;
  requireVerifiedSeeker?: boolean;
  allowPreviousReleases?: boolean;
  walletAllowlist?: string[];
};

export function isPolicyAudienceBroadened(before: AudiencePolicy, after: AudiencePolicy) {
  const previousWallets = new Set(before.walletAllowlist ?? []);
  const nextWallets = after.walletAllowlist ?? [];
  return Boolean(
    (before.requireInviteAcceptance && !after.requireInviteAcceptance) ||
    (before.testerGroupId && before.testerGroupId !== after.testerGroupId) ||
    (before.requireLinkedWallet && !after.requireLinkedWallet) ||
    (before.requireVerifiedSeeker && !after.requireVerifiedSeeker) ||
    (!before.allowPreviousReleases && after.allowPreviousReleases) ||
    (previousWallets.size > 0 && (nextWallets.length === 0 || nextWallets.some((address) => !previousWallets.has(address)))),
  );
}
