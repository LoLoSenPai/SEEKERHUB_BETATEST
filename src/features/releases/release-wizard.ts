import bs58 from "bs58";
import { isPolicyAudienceBroadened } from "@/src/lib/access";
import { formatBytes } from "@/src/lib/utils";
import type { PublishReleaseInput } from "./publish-input";

export type Policy = PublishReleaseInput["accessPolicy"];
export type PreviousRelease = { version: string; policy: Policy | null };
export type AppWideCounts = { total: number; byGroup: Record<string, number> };

export function existingTesters(counts: AppWideCounts, groupId?: string | null) {
  return groupId ? counts.byGroup[groupId] ?? 0 : counts.total;
}
export type Group = { id: string; name: string };
export type Limits = {
  maxApkBytes: number; freeBytes: number; effectiveBytes: number;
  retained: number; active: number; maxStoredReleases: number;
};
export type Audience = {
  preset: "invite" | "group" | "wallet" | "seeker" | "custom";
  requireInvite: boolean;
  groupId: string;
  requireWallet: boolean;
  requireSeeker: boolean;
  recommendMobile: boolean;
  allowPrevious: boolean;
  allowlist: string;
};
export type LinkSettings = { scope: "release" | "project" | "existing"; limit: string; expiry: string };
export const initialLink: LinkSettings = { scope: "release", limit: "", expiry: "" };
export type Beta = NonNullable<PublishReleaseInput["invitation"]["beta"]>;
export type BetaDraft = Omit<Beta, "category"> & { category: Beta["category"] | "" };
export type BetaAudience = "android" | "wallet" | "seeker";
export type Distribution = Omit<BetaDraft, "mode"> & {
  mode: "PRIVATE" | Beta["mode"];
  audience: BetaAudience;
  link: LinkSettings;
};
export const betaCategories = {
  GAMES: "Games", DEFI: "DeFi", SOCIAL: "Social", TOOLS: "Tools", OTHER: "Other",
} satisfies Record<Beta["category"], string>;
export const betaAudiences = {
  android: "Android", wallet: "Solana wallet", seeker: "Seeker Genesis Token",
} satisfies Record<BetaAudience, string>;

export function initialDistribution(publisherName?: string | null, draft?: {
  policy?: Policy; invitation?: PublishReleaseInput["invitation"];
}): Distribution {
  const saved = draft?.invitation?.beta;
  const policy = saved ? draft?.policy : undefined;
  return {
    mode: saved?.mode ?? "PRIVATE",
    category: saved?.category ?? "",
    publisherName: saved?.publisherName ?? publisherName?.trim() ?? "",
    testingFocus: saved?.testingFocus ?? "",
    audience: policy?.requireVerifiedSeeker ? "seeker" : policy?.requireLinkedWallet ? "wallet" : "android",
    link: saved ? linkFromInvitation(draft?.invitation) : initialLink,
  };
}

export function betaPolicy(audience: BetaAudience): Policy {
  return {
    requireInviteAcceptance: false, testerGroupId: null, walletAllowlist: [],
    requireLinkedWallet: audience !== "android", requireVerifiedSeeker: audience === "seeker",
    requireSolanaMobile: false, allowPreviousReleases: false,
  };
}

export function copyPolicy(policy: Omit<Policy, "walletAllowlist"> & {
  walletEntries: Array<{ address: string }>;
}): Policy {
  return {
    requireInviteAcceptance: policy.requireInviteAcceptance, testerGroupId: policy.testerGroupId,
    requireLinkedWallet: policy.requireLinkedWallet, requireVerifiedSeeker: policy.requireVerifiedSeeker,
    requireSolanaMobile: policy.requireSolanaMobile, allowPreviousReleases: policy.allowPreviousReleases,
    walletAllowlist: policy.walletEntries.map(entry => entry.address),
  };
}

export function linkFromInvitation(invitation?: PublishReleaseInput["invitation"]): LinkSettings {
  if (!invitation) return initialLink;
  return { scope: invitation.scope, limit: invitation.maxUses?.toString() ?? "", expiry: invitation.expiresAt ?? "" };
}

// Keep the ISO instant until edited, including during a repeated hour at DST end.
export function localExpiry(value: string) {
  if (!value.endsWith("Z")) return value;
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString()
    .replace(/Z$/, "").replace(/\.000$/, "").replace(/(:\d\d):00$/, "$1");
}

export function audienceFromPolicy(policy?: Policy): Audience {
  return {
    preset: policy ? "custom" : "invite",
    requireInvite: policy?.requireInviteAcceptance ?? true,
    requireWallet: policy?.requireLinkedWallet ?? false,
    requireSeeker: policy?.requireVerifiedSeeker ?? false,
    recommendMobile: policy?.requireSolanaMobile ?? false,
    allowPrevious: policy?.allowPreviousReleases ?? false,
    groupId: policy?.testerGroupId ?? "",
    allowlist: policy?.walletAllowlist.join("\n") ?? "",
  };
}

export function selectPreset(current: Audience, preset: Audience["preset"]): Audience {
  if (preset === "custom") return { ...current, preset };
  return {
    ...current, preset,
    groupId: preset === "group" ? current.groupId : "",
    requireInvite: preset !== "wallet",
    requireWallet: preset === "wallet" || preset === "seeker",
    requireSeeker: preset === "seeker",
    allowlist: preset === "wallet" ? current.allowlist : "",
  };
}

export function policyFor(audience: Audience): Policy {
  const wallets = audience.allowlist.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  return {
    requireInviteAcceptance: audience.requireInvite,
    testerGroupId: audience.groupId || null,
    requireLinkedWallet: audience.requireWallet || audience.requireSeeker || wallets.length > 0,
    requireVerifiedSeeker: audience.requireSeeker,
    requireSolanaMobile: audience.recommendMobile,
    allowPreviousReleases: audience.allowPrevious,
    walletAllowlist: [...new Set(wallets)],
  };
}

export function capacityError(limits: Limits) {
  if (limits.retained + limits.active >= limits.maxStoredReleases) {
    return "No release slots left. Wait for an active upload to expire or for a trashed build to be purged, then refresh.";
  }
  if (!limits.effectiveBytes) return "No APK capacity left. Check your storage and per-APK limit, then refresh.";
  return "";
}

export function apkError(file: Pick<File, "name" | "size"> | null, limits: Limits) {
  const blocked = capacityError(limits);
  if (blocked) return blocked;
  if (!file || file.name.length <= 4 || !/\.apk$/i.test(file.name) || !Number.isSafeInteger(file.size) || file.size <= 0) {
    return "Choose one non-empty .apk file, not an AAB or ZIP bundle.";
  }
  if (file.size > limits.effectiveBytes) {
    return `This APK is too large. Current limit: ${limits.effectiveBytes.toLocaleString("en-US")} bytes (${formatBytes(limits.effectiveBytes)}).`;
  }
  return "";
}

export function appendTestTask(notes: string) {
  return notes + (notes && !notes.endsWith("\n") ? "\n" : "") + "- [ ] ";
}

export function checkNotes(value: string) {
  if (!value.replace(/^- \[ \] /gm, "").trim() || value.length > 8_000) {
    throw new Error("Add release notes (up to 8,000 characters).");
  }
  return value.trim();
}

export function preparePublication(notes: string, audience: Audience, link: LinkSettings, groups: Group[]): PublishReleaseInput {
  const changelog = checkNotes(notes);
  const accessPolicy = policyFor(audience);
  const { testerGroupId, walletAllowlist, requireInviteAcceptance } = accessPolicy;
  if ((audience.preset === "group" || testerGroupId) && !groups.some(group => group.id === testerGroupId)) {
    throw new Error("Select a tester group from this app.");
  }
  if ((!requireInviteAcceptance || audience.preset === "wallet") && !walletAllowlist.length) {
    throw new Error("Choose an invite link or add at least one allowed wallet.");
  }
  if (walletAllowlist.length > 1_000) throw new Error("Use up to 1,000 allowed wallets.");
  for (const address of walletAllowlist) {
    if (address.length > 44 || bs58.decodeUnsafe(address)?.length !== 32) {
      throw new Error("Enter a valid Solana address on each line.");
    }
  }
  return { changelog, accessPolicy, invitation: prepareLink(requireInviteAcceptance ? link : initialLink) };
}

function prepareLink({ scope, limit, expiry }: LinkSettings): PublishReleaseInput["invitation"] {
  if (scope === "existing") return { scope, maxUses: null, expiresAt: null };
  const maxUses = limit ? Number(limit) : null;
  if (maxUses !== null && (!/^\d+$/.test(limit) || !Number.isSafeInteger(maxUses) || maxUses < 1 || maxUses > 10_000)) {
    throw new Error("Tester places must be between 1 and 10,000, or empty for unlimited.");
  }
  const date = expiry ? new Date(expiry) : null;
  if (date && !(date.getTime() > Date.now())) throw new Error("Choose an expiration in the future.");
  return { scope, maxUses, expiresAt: date?.toISOString() ?? null };
}

// Keep the unlisted fallback out of the draft when the builder switches to Public.
export function listingCategory(mode: Distribution["mode"], category: BetaDraft["category"]) {
  return mode === "UNLISTED" && !category ? "OTHER" : category;
}

export function prepareListingDetails(mode: Beta["mode"], settings: Omit<BetaDraft, "mode">): Omit<Beta, "mode"> {
  const category = listingCategory(mode, settings.category);
  const publisherName = settings.publisherName.trim();
  const testingFocus = settings.testingFocus.trim();
  if (publisherName.length < 2 || publisherName.length > 64) throw new Error("Enter a public publisher name (2 to 64 characters).");
  if (!category || !Object.hasOwn(betaCategories, category)) throw new Error("Choose a category for your public listing.");
  if (!testingFocus || testingFocus.length > 500) throw new Error("Describe what to test (1 to 500 characters).");
  return { publisherName, category, testingFocus };
}

export function prepareBetaPublication(notes: string, settings: Distribution): PublishReleaseInput {
  const { mode, audience, link } = settings;
  if (mode === "PRIVATE") throw new Error("Choose how to share this beta.");
  const details = prepareListingDetails(mode, settings);
  return {
    changelog: checkNotes(notes),
    accessPolicy: betaPolicy(audience),
    invitation: { ...prepareLink({ ...link, scope: "release" }), beta: { mode, ...details } },
  };
}

export function needsConfirmation(previous: PreviousRelease | null, input: PublishReleaseInput) {
  if (input.invitation.beta) return true;
  if (input.accessPolicy.requireInviteAcceptance && input.invitation.scope === "project") return true;
  if (!previous) return input.accessPolicy.allowPreviousReleases;
  return !previous.policy || isPolicyAudienceBroadened(previous.policy, input.accessPolicy);
}
