"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { authClient } from "@/src/lib/auth-client";
import { getAuthReturnTo } from "@/src/lib/auth-navigation";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { PasswordInput } from "@/src/components/ui/password-input";

export function VerificationResendForm({ initialEmail, returnTo }: { initialEmail?: string; returnTo: string }) {
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  return (
    <form className="grid gap-4" onSubmit={async (event) => {
      event.preventDefault();
      if (inFlight.current) return;
      const email = String(new FormData(event.currentTarget).get("email") ?? "");
      inFlight.current = true;
      setPending(true);
      try {
        const result = await authClient.sendVerificationEmail({ email, callbackURL: returnTo });
        if (result.error) throw new Error(result.error.message ?? "Unable to send verification email.");
        toast.success("Verification email sent.");
      } catch {
        toast.error("Unable to send verification email. Please try again.");
      } finally {
        inFlight.current = false;
        setPending(false);
      }
    }}>
      <div className="grid gap-2">
        <Label htmlFor="verify-email">Email</Label>
        <Input id="verify-email" name="email" type="email" autoComplete="email" defaultValue={initialEmail} disabled={pending} required />
        {initialEmail && <p className="text-xs leading-5 text-muted-foreground">
          Signed up with a typo? <Link href={`/sign-up?returnTo=${encodeURIComponent(returnTo)}`} className="font-semibold text-brand underline">Sign up with the correct email</Link>.
        </p>}
      </div>
      <Button disabled={pending}>{pending ? "Sending..." : "Resend verification email"}</Button>
    </form>
  );
}

export function ForgotPasswordForm({ returnTo = "/dashboard" }: { returnTo?: string } = {}) {
  const inFlight = useRef(false);
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);
  return sent ? <p role="status" className="text-sm leading-6 text-muted-foreground">If that account exists, a reset link has been sent. Check your inbox and spam folder.</p> : (
    <form className="grid gap-4" onSubmit={async (event) => {
      event.preventDefault();
      if (inFlight.current) return;
      const email = String(new FormData(event.currentTarget).get("email") ?? "");
      inFlight.current = true;
      setPending(true);
      try {
        const result = await authClient.requestPasswordReset({ email, redirectTo: `/reset-password?returnTo=${encodeURIComponent(getAuthReturnTo({ returnTo }))}` });
        if (result.error) throw new Error("Unable to request a reset link.");
        setSent(true);
      } catch {
        toast.error("Unable to send reset link. Please try again.");
        inFlight.current = false;
        setPending(false);
      }
    }}>
      <p className="text-sm text-muted-foreground">Enter your account email to request a reset link.</p>
      <div className="grid gap-2">
        <Label htmlFor="reset-email">Email</Label>
        <Input id="reset-email" name="email" type="email" autoComplete="email" placeholder="you@example.com" disabled={pending} required />
      </div>
      <Button disabled={pending}>{pending ? "Sending..." : "Send reset link"}</Button>
    </form>
  );
}

export function ResetPasswordForm({ token, returnTo = "/dashboard" }: { token: string; returnTo?: string }) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  return (
    <form className="grid gap-4" onSubmit={async (event) => {
      event.preventDefault();
      if (inFlight.current) return;
      const password = String(new FormData(event.currentTarget).get("password") ?? "");
      inFlight.current = true;
      setPending(true);
      try {
        const result = await authClient.resetPassword({ newPassword: password, token });
        if (result.error) throw new Error(result.error.message ?? "Unable to reset password.");
        toast.success("Password updated.");
        router.push(`/sign-in?method=password&returnTo=${encodeURIComponent(getAuthReturnTo({ returnTo }))}`);
      } catch {
        setFailed(true);
        inFlight.current = false;
        setPending(false);
      }
    }}>
      <Label htmlFor="new-password">New password</Label>
      <PasswordInput id="new-password" name="password" autoComplete="new-password" minLength={8} required disabled={pending} />
      <Button disabled={pending}>{pending ? "Updating..." : "Update password"}</Button>
      {failed && !pending && <p role="alert" className="text-sm text-muted-foreground">
        Password not updated. Try again or <Link className="font-semibold text-brand underline" href={`/forgot-password?returnTo=${encodeURIComponent(getAuthReturnTo({ returnTo }))}`}>request a new link</Link>.
      </p>}
    </form>
  );
}
