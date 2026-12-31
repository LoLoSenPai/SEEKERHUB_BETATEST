"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { authClient } from "@/src/lib/auth-client";
import { getAuthReturnTo, getEmailAuthMethod, type EmailAuthMethod } from "@/src/lib/auth-navigation";
import { Button } from "@/src/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/src/components/ui/card";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { PasswordInput } from "@/src/components/ui/password-input";

export function EmailAuthForm({
  mode,
  returnTo: requestedReturnTo,
  defaultMethod,
  publicEntry = false,
  initialEmail,
}: {
  mode: "sign-in" | "sign-up";
  intent?: "builder" | "tester";
  returnTo: string;
  defaultMethod?: EmailAuthMethod;
  publicEntry?: boolean;
  initialEmail?: string;
}) {
  const router = useRouter();
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [method, setMethod] = useState(() => getEmailAuthMethod(mode, defaultMethod));
  const isMagicLink = mode === "sign-in" && method === "magic";
  const returnTo = getAuthReturnTo({ returnTo: requestedReturnTo });
  const publishing = /^\/builder(?:[/?#]|$)/.test(returnTo);
  const testing = /^\/(tester|invite)(?:[/?#]|$)/.test(returnTo);
  const limited = "Too many attempts. Wait a few minutes before trying again.";
  const liveFeedback = returnTo.startsWith("/live/");

  return (
    <Card className={publicEntry ? "border-0 bg-transparent" : "w-full max-w-lg rounded-3xl shadow-sm"}>
      {publicEntry ? (
        <CardDescription className="mb-4">
          {mode === "sign-up" ? "One account for testing and publishing."
            : publishing ? "Publishing requires a verified email. A wallet can help you sign in, but it does not verify your email."
            : testing ? "Use the same email or wallet you tested with."
            : liveFeedback ? "Sign in to message the developer privately and follow their replies."
            : isMagicLink ? "Sign in or create an account with an email link."
            : "Enter your account email and password."}
        </CardDescription>
      ) : <CardHeader className="mb-4">
        <CardDescription>
          {mode === "sign-up"
            ? "Use your name, email and a password. Verify your email to finish setting up your account."
            : isMagicLink
              ? /^\/builder(?:[/?#]|$)/.test(returnTo)
                ? "Publishing requires a verified email, even with a wallet. Use a magic link to sign in or create your account."
                : /^\/(tester|invite)(?:[/?#]|$)/.test(returnTo)
                  ? "Use the same email or wallet you tested with. To keep guest access, open the email link in this browser."
                  : "Sign in or create an account by email. Open the link in this browser to keep guest access."
              : "Enter the email and password for your account."}
        </CardDescription>
      </CardHeader>}
      <CardContent className={publicEntry ? "p-0" : undefined}>
        <form
          className="grid gap-4"
          onSubmit={async (event) => {
            event.preventDefault();
            if (inFlight.current) return;
            inFlight.current = true;
            const formData = new FormData(event.currentTarget);
            const name = String(formData.get("name") ?? "");
            const email = String(formData.get("email") ?? "").trim();
            const password = String(formData.get("password") ?? "");
            setLoading(true);
            setError(null);

            try {
              if (isMagicLink) {
                const result = await authClient.signIn.magicLink({
                  email,
                  callbackURL: returnTo,
                  newUserCallbackURL: returnTo,
                  errorCallbackURL: `/sign-in?returnTo=${encodeURIComponent(returnTo)}`,
                });
                if (publicEntry && result.error?.status === 429) throw new Error(limited);
                if (result.error) throw new Error(result.error.message ?? "Unable to send the sign-in link.");
                router.push(`/magic-link-sent?email=${encodeURIComponent(email)}&returnTo=${encodeURIComponent(returnTo)}`);
                return;
              }

              const result =
                mode === "sign-up"
                  ? await authClient.signUp.email({ name, email, password, callbackURL: returnTo })
                  : await authClient.signIn.email({ email, password, callbackURL: returnTo });
              if (publicEntry && result.error?.status === 429) throw new Error(limited);
              if (result.error) throw new Error(result.error.message ?? "Authentication failed.");

              if (mode === "sign-up") {
                router.push(`/verify-email?email=${encodeURIComponent(email)}&returnTo=${encodeURIComponent(returnTo)}`);
              } else {
                router.push(returnTo);
              }
            } catch (caught) {
              setError(caught instanceof Error ? caught.message : "Unable to contact the authentication service.");
              inFlight.current = false;
              setLoading(false);
            }
          }}
        >
          {mode === "sign-up" ? (
            <div className="grid gap-2">
              <Label htmlFor="name">Name</Label>
              <Input id="name" name="name" autoComplete="name" placeholder="Your name" required disabled={loading} />
            </div>
          ) : null}
          <div className="grid gap-2">
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" defaultValue={initialEmail} autoComplete="email" placeholder="you@example.com" required disabled={loading} />
          </div>
          {!isMagicLink ? (
            <div className="grid gap-2">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="password">Password</Label>
                {mode === "sign-in" ? <Link href={`/forgot-password?returnTo=${encodeURIComponent(returnTo)}`} className="text-xs font-semibold text-muted-foreground hover:text-foreground">Forgot password?</Link> : null}
              </div>
              <PasswordInput id="password" name="password" autoComplete={mode === "sign-in" ? "current-password" : "new-password"} minLength={8} required disabled={loading} />
            </div>
          ) : null}
          <div aria-live="polite" className="empty:hidden">
            {error ? (
              <div className={publicEntry ? "flex items-center gap-2 text-sm text-danger" : "flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"}>
                <AlertCircle className="size-4" />{error}
              </div>
            ) : null}
          </div>
          {publicEntry && (isMagicLink || mode === "sign-up") && (
            <p className="text-sm leading-5 text-muted-foreground">
              {isMagicLink ? (liveFeedback ? "Open the email link to return to the app." : "Open the link in this browser to keep guest access.") : "Use at least 8 characters. Check your email after signing up to confirm your address."}
            </p>
          )}
          <Button type="submit" disabled={loading}>
            {loading ? (isMagicLink ? "Sending link..." : mode === "sign-in" ? "Signing in..." : "Creating account...") : isMagicLink ? "Send magic link" : mode === "sign-in" ? "Sign in" : "Create account"}
          </Button>
          {mode === "sign-in" ? (
            <Button type="button" variant="ghost" className="h-8 text-brand" disabled={loading} onClick={() => {
              setMethod(isMagicLink ? "password" : "magic");
              setError(null);
            }}>
              {isMagicLink ? "Use a password instead" : "Use an email link instead"}
            </Button>
          ) : null}
          <div className="text-center text-sm text-muted-foreground">
            {mode === "sign-in" ? "New here? " : "Already have an account? "}
            <Link href={`${mode === "sign-in" ? "/sign-up" : "/sign-in"}?returnTo=${encodeURIComponent(returnTo)}`} className="font-medium text-foreground hover:underline">
              {mode === "sign-in" ? "Create account" : "Sign in"}
            </Link>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
