"use client";

import { useId, useRef, useState } from "react";
import { authClient } from "@/src/lib/auth-client";
import { getAuthReturnTo } from "@/src/lib/auth-navigation";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";

export function AddAccountEmailForm({ returnTo }: { returnTo: string }) {
  const emailId = useId();
  const inFlight = useRef(false);
  const [email, setEmail] = useState("");
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form className="grid gap-4" onSubmit={async (event) => {
      event.preventDefault();
      if (inFlight.current) return;
      const newEmail = submittedEmail ?? email.trim();
      let navigating = false;
      inFlight.current = true;
      setPending(true);
      setError(null);
      try {
        const result = submittedEmail
          ? await authClient.$fetch("/email-otp/change-email", { method: "POST", body: { newEmail, otp: code } })
          : await authClient.$fetch("/email-otp/request-email-change", { method: "POST", body: { newEmail } });
        if (result.error) {
          setError(result.error.status === 429 ? "Too many attempts. Try again in 15 minutes."
            : submittedEmail ? "Could not verify this code. Check it or request another one." : "Unable to send a code. Sign in with your wallet and try again.");
          return;
        }
        if (submittedEmail) {
          window.location.assign(getAuthReturnTo({ returnTo }));
          navigating = true;
          return;
        }
        setSubmittedEmail(newEmail);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Unable to contact the authentication service.");
      } finally {
        if (!navigating) {
          inFlight.current = false;
          setPending(false);
        }
      }
    }}>
      <div>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">We’ll email you a code to enter on this page. You keep the same account, linked wallet and existing access.</p>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">Use an email not already linked to SeekerHub. Accounts are not automatically merged.</p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={emailId}>Account email</Label>
        <Input id={emailId} name="email" type="email" autoComplete="email" placeholder="you@example.com" required value={submittedEmail ?? email} onChange={(event) => setEmail(event.target.value)} readOnly={submittedEmail !== null} disabled={pending} />
      </div>
      {submittedEmail && <div className="grid gap-2">
        <Label htmlFor={emailId + "-code"}>Verification code</Label>
        <Input id={emailId + "-code"} autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required
          value={code} onChange={event => setCode(event.target.value)} disabled={pending} />
      </div>}
      <div aria-live="polite">
        {submittedEmail ? <p role="status" className="text-sm leading-6 text-muted-foreground">Check your inbox for a 6-digit code. It expires in 10 minutes. No email? Check spam or try a different address.</p> : null}
        {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
      </div>
      <Button type="submit" disabled={pending}>{submittedEmail ? pending ? "Verifying..." : "Verify email" : pending ? "Sending..." : "Send verification code"}</Button>
      {submittedEmail ? <Button type="button" variant="ghost" disabled={pending} onClick={() => {
        setEmail(submittedEmail);
        setSubmittedEmail(null);
        setCode("");
        setError(null);
      }}>Change email or request a new code</Button> : null}
    </form>
  );
}
