"use client";

import { useEffect, useEffectEvent, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import { storeRequest } from "./client";
import type { StoreSummary } from "./summaries";

export function RefreshMetadata({ projectId, revision, stale }: Pick<StoreSummary, "projectId" | "revision" | "stale">) {
  const router = useRouter();
  const attempted = useRef(false);
  const [pending, start] = useTransition();
  const [message, setMessage] = useState("");

  function refresh(automatic = false) {
    if (pending) return;
    attempted.current = true;
    start(async () => {
      setMessage("");
      try {
        const { status } = await storeRequest<{ status: "ACTIVE" | "SUSPENDED" }>({
          action: "refresh", projectId, revision,
        });
        if (status === "SUSPENDED") setMessage("Store connection suspended.");
        else if (!automatic) setMessage("Metadata refreshed.");
        router.refresh();
      } catch {
        setMessage("Couldn’t refresh metadata. Please try again.");
      }
    });
  }

  // Keep the attempt across Strict Mode replay and new revisions from router.refresh().
  const refreshOnOpen = useEffectEvent(() => {
    if (!attempted.current) refresh(true);
  });
  useEffect(() => {
    if (stale) refreshOnOpen();
  }, [stale]);

  return <div className="space-y-1">
    <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => refresh()}>
      <RefreshCw size={15} aria-hidden className={pending ? "motion-safe:animate-spin" : undefined} />
      {pending ? "Refreshing…" : "Refresh metadata"}
    </Button>
    {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
  </div>;
}
