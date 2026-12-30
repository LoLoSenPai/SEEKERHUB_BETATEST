"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/src/components/ui/button";

export function AcceptInvitation({ token, accepted }: { token: string; accepted?: boolean }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function accept() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/live/invite/" + encodeURIComponent(token), {
        method: "POST", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "accept" }),
      });
      if (response.status === 401) {
        window.location.reload();
        return;
      }
      if (response.ok) {
        const { liveId } = await response.json();
        if (typeof liveId !== "string" || !/^[0-9a-f-]{36}$/i.test(liveId)) throw new Error();
        window.location.replace("/live/" + liveId);
        return;
      }
      setError(response.status === 404 ? "This invitation is unavailable. Ask the publisher for a new link." :
        response.status === 429 ? "Too many attempts. Please try again later." :
        "We couldn’t verify this invitation. Try again in a moment.");
    } catch {
      setError("No confirmation received. Check your connection and try again.");
    }
    setPending(false);
  }

  return <div className="space-y-3">
    <Button size="lg" className="w-full" type="button" disabled={pending} onClick={accept}>
      {pending ? <><Loader2 size={18} className="animate-spin" aria-hidden />Checking invitation…</> :
        accepted ? "Open feedback" : "Accept invitation"}
    </Button>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </div>;
}
