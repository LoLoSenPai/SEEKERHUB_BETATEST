import { z } from "zod";
import { PublicKey } from "@solana/web3.js";

// This is only a technical request ceiling. The builder profile quota is
// enforced transactionally by reserveUploadQuota before an upload URL exists.
const MAX_UPLOAD_REQUEST_BYTES = 5 * 1024 * 1024 * 1024;

function isSolanaAddress(value: string) {
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

export const solanaAddressSchema = z.string().trim().refine(isSolanaAddress, "Invalid Solana address.");

function normalizeOptionalDateTimeInput(value: unknown) {
  if (typeof value !== "string") {
    return value;
  }

  const trimmed = value.trim();

  if (!trimmed) {
    return null;
  }

  const parsedDate = new Date(trimmed);

  if (Number.isNaN(parsedDate.getTime())) {
    return trimmed;
  }

  return parsedDate.toISOString();
}

export const projectInputSchema = z.object({
  name: z.string().min(2).max(80),
  publisherName: z.string().trim().max(64).optional(),
  description: z.string().max(500).optional().or(z.literal("")),
});

export const accessPolicyInputSchema = z.object({
  requireInviteAcceptance: z.boolean().default(true),
  testerGroupId: z.string().optional().nullable(),
  requireLinkedWallet: z.boolean().default(false),
  requireSolanaMobile: z.boolean().default(false),
  requireVerifiedSeeker: z.boolean().default(false),
  allowPreviousReleases: z.boolean().default(false),
  walletAllowlist: z.array(solanaAddressSchema).max(1_000).default([]),
}).transform((policy) => {
  const walletAllowlist = [...new Set(policy.walletAllowlist)];
  return {
    ...policy,
    walletAllowlist,
    requireLinkedWallet: policy.requireLinkedWallet || walletAllowlist.length > 0 || policy.requireVerifiedSeeker,
  };
});

export const betaDetailsSchema = z.strictObject({
  category: z.enum(["GAMES", "DEFI", "SOCIAL", "TOOLS", "OTHER"]),
  publisherName: z.string().trim().min(2).max(64),
  testingFocus: z.string().trim().min(1).max(500),
});

// Expiry is checked when publishing a draft, not when recovering an upload or a committed publish.
export const releaseInvitationSchema = z.object({
  scope: z.enum(["release", "project", "existing"]).default("release"),
  maxUses: z.number().int().min(1).max(10_000).nullable().default(null),
  expiresAt: z.string().datetime().nullable().default(null),
  beta: betaDetailsSchema.extend({ mode: z.enum(["PUBLIC", "UNLISTED"]) }).optional(),
}).refine(value => value.scope !== "existing" || (value.maxUses === null && value.expiresAt === null),
  "Existing invitations keep their own limits and expiration.")
  .refine(value => !value.beta || value.scope === "release",
    { path: ["scope"], message: "An open beta must be limited to this release." });

export function validateReleaseAudience({ invitation, accessPolicy }: {
  invitation?: z.infer<typeof releaseInvitationSchema>;
  accessPolicy: z.infer<typeof accessPolicyInputSchema>;
}, ctx: z.RefinementCtx) {
  if (invitation?.beta) {
    const reject = (field: keyof typeof accessPolicy, message: string) =>
      ctx.addIssue({ code: "custom", path: ["accessPolicy", field], message });
    if (accessPolicy.requireInviteAcceptance) reject("requireInviteAcceptance", "Open betas do not use invitations.");
    if (accessPolicy.allowPreviousReleases) reject("allowPreviousReleases", "Open betas cannot include older releases.");
    if (accessPolicy.requireSolanaMobile) reject("requireSolanaMobile", "Open betas cannot require a specific phone.");
    if (accessPolicy.testerGroupId != null) reject("testerGroupId", "Open betas cannot use a tester group.");
    if (accessPolicy.walletAllowlist.length) reject("walletAllowlist", "Open betas cannot use a wallet list.");
    return;
  }
  if (invitation?.scope === "existing" && !accessPolicy.requireInviteAcceptance) {
    ctx.addIssue({ code: "custom", path: ["invitation"], message: "Existing app-wide access requires an invitation." });
  }
  if (!accessPolicy.requireInviteAcceptance && !accessPolicy.walletAllowlist.length) {
    ctx.addIssue({ code: "custom", path: ["accessPolicy", "walletAllowlist"], message: "Choose an invite link or add at least one allowed wallet." });
  }
}

export const releaseDraftInputSchema = z.object({
  projectId: z.string().cuid(),
  versionName: z.string().min(1).max(32),
  versionCode: z.coerce.number().int().positive().max(1_000_000_000),
  changelog: z.string().min(1).max(8_000),
  accessPolicy: accessPolicyInputSchema,
  invitation: releaseInvitationSchema.optional(),
}).superRefine(validateReleaseAudience);

export const inviteInputSchema = z.object({
  projectId: z.string().cuid(),
  releaseId: z.string().cuid().optional().nullable(),
  testerGroupId: z.string().cuid().optional().nullable(),
  label: z.string().min(2).max(80),
  maxUses: z.coerce.number().int().positive().max(10_000).optional().nullable(),
  expiresAt: z.preprocess(normalizeOptionalDateTimeInput, z.string().datetime().optional().nullable()),
});

export const feedbackInputSchema = z.object({
  releaseId: z.string().cuid(),
  type: z.enum(["BUG", "IDEA", "INSTALLATION", "GENERAL"]).optional(),
  sentiment: z.enum(["POSITIVE", "NEUTRAL", "NEGATIVE"]).nullish(),
  title: z.string().trim().max(120).nullish(),
  description: z.string().trim().min(1).max(5_000),
  severity: z.enum(["NONE", "LOW", "MEDIUM", "HIGH", "CRITICAL"]).nullish(),
  deviceProfileId: z.string().cuid().optional().nullable(),
  deviceContext: z
    .object({
      isSeeker: z.boolean(),
      isSolanaMobileCapable: z.boolean(),
      hasMobileWalletAdapterContext: z.boolean(),
      recognitionSource: z.enum(["NONE", "USER_AGENT", "WALLET_CONTEXT"]),
      browserName: z.string().optional(),
      browserVersion: z.string().optional(),
      osName: z.string().optional(),
      osVersion: z.string().optional(),
      deviceClass: z.enum(["MOBILE", "TABLET", "DESKTOP", "UNKNOWN"]).optional(),
      platformLabel: z.string().optional(),
    })
    .optional(),
});

export const deviceContextInputSchema = z.object({
  browserName: z.string().optional(),
  browserVersion: z.string().optional(),
  osName: z.string().optional(),
  osVersion: z.string().optional(),
  deviceClass: z.enum(["MOBILE", "TABLET", "DESKTOP", "UNKNOWN"]),
  platformLabel: z.string().optional(),
  isSeeker: z.boolean(),
  isSolanaMobileCapable: z.boolean(),
  hasMobileWalletAdapterContext: z.boolean(),
  recognitionSource: z.enum(["NONE", "USER_AGENT", "WALLET_CONTEXT"]),
});

export const createUploadSessionSchema = z.object({
  projectId: z.string().cuid(),
  fileName: z.string().min(1),
  contentType: z.string().min(1),
  fileSize: z.coerce.number().int().positive().max(MAX_UPLOAD_REQUEST_BYTES),
  draft: releaseDraftInputSchema,
});

export const finalizeUploadSchema = z.object({
  sessionId: z.string().cuid(),
});

export const claimInviteSchema = z.object({
  token: z.string().min(20),
});

export const walletChallengeSchema = z.object({
  address: solanaAddressSchema,
  purpose: z.enum(["LINK", "VERIFY_SGT", "SIGN_IN"]).default("LINK"),
});

export const walletLinkSchema = z.object({
  challengeId: z.string().cuid(),
  address: solanaAddressSchema,
  signature: z.string().min(40),
});

export const verifySeekerSchema = walletLinkSchema;
