"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { authClient } from "@/src/lib/auth-client";
import { Button } from "@/src/components/ui/button";
import { safeReturnTo } from "@/src/lib/redirect";

export function JoinButton({ id, hasSession }: { id: string; hasSession: boolean }) {
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [refreshing, transition] = useTransition();
  const [error, setError] = useState("");
  const router = useRouter();

  async function join() {
    if (locked.current || refreshing) return;
    locked.current = true;
    setError("");
    setBusy(true);
    try {
      if (!hasSession) {
        const session = await authClient.getSession();
        if (session.error) throw new Error("We couldn't check your session. Try again.");
        if (!session.data) {
          const guest = await authClient.signIn.anonymous();
          if (guest.error) throw new Error("We couldn't start a guest session. Sign in or try again.");
        }
      }
      const response = await fetch("/api/betas/" + id + "/join", {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.redirectTo) {
        setError(data?.error ?? "Couldn't join. Please try again.");
        transition(() => router.refresh());
        return;
      }
      transition(() => {
        router.push(safeReturnTo(data.redirectTo, "/tester"));
        router.refresh();
      });
    } catch (reason) {
      setError(reason instanceof TypeError ? "Connection interrupted. Try joining again." :
        reason instanceof Error ? reason.message : "Something went wrong. Please try again.");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return <>
    <Button className="min-h-13 w-full text-base" disabled={busy || refreshing} onClick={join} type="button">
      {busy || refreshing ? <><LoaderCircle className="animate-spin" aria-hidden="true" />Joining…</> : <>Join beta <ArrowRight aria-hidden="true" /></>}
    </Button>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </>;
}
