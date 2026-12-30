"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/src/components/ui/button";
import { storeRequest } from "./client";

export function DisconnectStore({ projectId, revision, pending }: { projectId: string; revision: string; pending: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, start] = useTransition();
  const [error, setError] = useState("");
  const router = useRouter();
  if (!confirm) return <Button variant="outline" size="sm" onClick={() => setConfirm(true)}>
    {pending ? "Withdraw request" : "Disconnect Store"}
  </Button>;
  return <div className="space-y-2 text-sm">
    <p>{pending ? "Withdraw this request?" : "Stop access to the page and all conversations?"} Reconnecting requires a new signature.</p>
    <div className="flex gap-2">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => { setConfirm(false); setError(""); }}>Cancel</Button>
      <Button size="sm" variant="danger" disabled={busy} onClick={() => start(async () => {
        try {
          await storeRequest({ action: "unlink", projectId, revision });
          router.refresh();
        } catch { setError("Could not confirm the change. Refresh the page to check."); }
      })}>{busy ? "Updating..." : pending ? "Confirm withdrawal" : "Confirm disconnect"}</Button>
    </div>
    {error && <p role="alert" className="text-danger">{error}</p>}
  </div>;
}
