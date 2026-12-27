import type { AccessDecision } from "@/src/lib/access";

export type RetestCheck = { kind: "ready" | "verify" | "invite" | "join" | "blocked"; message: string };

export function retestCheck(decision?: AccessDecision): RetestCheck {
  if (decision?.canSubmitFeedback) return { kind: "ready", message: "This tester already has access." };
  const reasons = decision?.reasons.filter(reason => reason.blocking).map(reason => reason.code) ?? [];
  if (!reasons.length || reasons.some(code => ["TESTER_REVOKED", "GROUP_REQUIRED", "WALLET_NOT_ALLOWLISTED", "INVITE_FULL"].includes(code))) {
    return { kind: "blocked", message: "This tester cannot access this build. Check the audience and available places or select another build." };
  }
  if (reasons.includes("BETA_JOIN_REQUIRED")) {
    return { kind: "join", message: "They will receive the link to join this beta. The normal requirements and place limit still apply." };
  }
  if (reasons.includes("INVITE_REQUIRED")) {
    return { kind: "invite", message: "This tester needs a personal invitation. It applies only to this build. Wallet and SGT checks still apply." };
  }
  if (decision?.canViewMetadata && reasons.some(code => code === "WALLET_REQUIRED" || code.startsWith("SGT_"))) {
    return { kind: "verify", message: "They will need to complete the wallet check before downloading." };
  }
  return { kind: "blocked", message: "Access is pending. Check the invitation or select another build." };
}
