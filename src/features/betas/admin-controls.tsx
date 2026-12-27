"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/src/components/ui/button";
import { Textarea } from "@/src/components/ui/textarea";

const labels = {
  approve: "Approve", reject: "Reject", feature: "Feature", unfeature: "Unfeature",
  suspend: "Suspend project", restore: "Restore project", resolve: "Resolve report",
};
const confirmations = {
  reject: "Confirm rejection", suspend: "Confirm suspension", restore: "Confirm restoration", resolve: "Confirm resolution",
};
export type ReviewAction = keyof typeof labels;
type Target = { id: string; updatedAt: string; reportId?: string };

export function reviewPayload(action: ReviewAction, { updatedAt, reportId }: Target, text = "", confirmed = false) {
  if (action === "approve" || action === "feature" || action === "unfeature") return { action, updatedAt };
  const note = text.trim();
  if (note.length < 5 || note.length > 500 || (action === "suspend" && !confirmed)) return null;
  if (action === "resolve") return reportId ? { action, updatedAt, note, reportId } : null;
  return { action, updatedAt, note };
}

export function AdminControls({ actions, ...target }: Target & { actions: ReviewAction[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState<keyof typeof confirmations | null>(null);
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");

  function reset() {
    setSelected(null);
    setNote("");
    setConfirmed(false);
    setError("");
  }

  function submit(action: ReviewAction) {
    if (pending) return;
    const body = reviewPayload(action, target, note, confirmed);
    setError("");
    if (!body) return;
    startTransition(async () => {
      try {
        const response = await fetch(`/api/admin/betas/${target.id}`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        });
        const result = await response.json();
        if (!response.ok || result.id !== target.id) {
          setError(typeof result.error === "string" ? result.error : "Could not update this beta. Refresh and try again.");
          return;
        }
        reset();
        router.refresh();
      } catch {
        setError("Could not confirm the update. Refresh to check the current status.");
      }
    });
  }

  if (!actions.length) return null;
  return <div className="grid gap-3 border-t border-border pt-4">
    {selected ? <form className="grid max-w-2xl gap-3" onSubmit={event => {
      event.preventDefault();
      submit(selected);
    }}>
      <strong>{labels[selected]}</strong>
      {selected === "restore" && <p>This restores private and unlisted releases. Public builds need a new review before they become available again.</p>}
      <label className="grid gap-1">
        Review note (5-500 characters){selected !== "resolve" && " · Visible to the builder"}
        <Textarea aria-label="Review note" required minLength={5} maxLength={500} disabled={pending}
          className="min-h-20 rounded-xl" value={note} onChange={event => setNote(event.target.value)} />
      </label>
      {selected === "suspend" && <label className="flex items-start gap-2 font-semibold text-danger">
        <input className="mt-1" type="checkbox" required disabled={pending} checked={confirmed}
          onChange={event => setConfirmed(event.target.checked)} />
        I confirm suspension of the entire project, including all private releases.
      </label>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit" variant={selected === "suspend" || selected === "reject" ? "danger" : "primary"}
          disabled={pending || !reviewPayload(selected, target, note, confirmed)}>
          {confirmations[selected]}
        </Button>
        <Button size="sm" type="button" disabled={pending} variant="ghost" onClick={reset}>Cancel</Button>
      </div>
    </form> : <div className="flex flex-wrap gap-2">
      {actions.map(action => <Button key={action} type="button" size="sm" disabled={pending}
        variant={action === "approve" || action === "resolve" ? "primary" : "outline"}
        className={action === "suspend" || action === "reject" ? "text-danger" : undefined}
        onClick={() => {
          if (action === "approve" || action === "feature" || action === "unfeature") submit(action);
          else { setError(""); setSelected(action); }
        }}>{labels[action]}</Button>)}
    </div>}
    {pending && <p role="status">Saving...</p>}
    {error && <p role="alert" className="text-danger">{error}</p>}
  </div>;
}
