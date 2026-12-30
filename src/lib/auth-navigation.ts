import { safeReturnTo } from "./redirect";

type AuthNavigationParams = {
  returnTo?: string | string[] | null;
  intent?: string | string[] | null;
};

export type EmailAuthMethod = "magic" | "password";

export function authHeading(returnTo: string, register = false) {
  const path = returnTo.split(/[?#]/, 1)[0].split("/")[1];
  if (path === "builder") return register ? "Create your publishing account" : "Start publishing";
  if (path === "invite") return register ? "Keep your invitation" : "Continue to your invitation";
  if (path === "live") return register ? "Create an account to give feedback" : "Continue to Store feedback";
  if (path === "tester") return register ? "Keep your beta access" : "Return to testing";
  return register ? "Create your SeekerHub account" : "Sign in to SeekerHub";
}

export function getAuthReturnTo({ returnTo, intent }: AuthNavigationParams = {}) {
  const fallback = intent === "builder" ? "/builder" : intent === "tester" ? "/tester" : "/dashboard";
  const target = safeReturnTo(typeof returnTo === "string" ? returnTo : undefined, fallback);
  const pathname = target.split(/[?#]/, 1)[0];
  return /^\/(?:sign-in|sign-up)(?:\/|$)/.test(pathname) ? fallback : target;
}

export function getEmailAuthMethod(mode: "sign-in" | "sign-up", defaultMethod?: string): EmailAuthMethod {
  return mode === "sign-up" || defaultMethod === "password" ? "password" : "magic";
}
