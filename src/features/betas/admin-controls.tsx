"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/src/components/ui/button";
import { Textarea } from "@/src/components/ui/textarea";
import styles from "./admin-review.module.css";

const labels = {
  approve: "Approve", requestChanges: "Request changes", reject: "Reject", feature: "Feature", unfeature: "Unfeature",
  suspend: "Suspend project", restore: "Restore project", resolve: "Resolve report",
};
const confirmations = {
  requestChanges: "Confirm request",
  reject: "Confirm rejection", suspend: "Confirm suspension", restore: "Confirm restoration", resolve: "Confirm resolution",
};
export type ReviewAction = keyof typeof labels;
type Target = { id: string; updatedAt: string; reportId?: string; isUpdate?: boolean };

function isDecision(action: ReviewAction) {
  return action === "approve" || action === "requestChanges" || action === "reject";
}

export function reviewPayload(action: ReviewAction, { updatedAt, reportId, isUpdate }: Target, text = "", confirmed = false) {
  const revision = isUpdate && isDecision(action) ? { revision: true } : {};
  if (action === "approve" || action === "feature" || action === "unfeature") return { action, updatedAt, ...revision };
  const note = text.trim();
  if (note.length < 5 || note.length > 500 || (action === "suspend" && !confirmed)) return null;
  if (action === "resolve") return reportId ? { action, updatedAt, note, reportId } : null;
  return { action, updatedAt, note, ...revision };
}

export function AdminControls({ actions, children, missingMedia = false, mediaCount = 0, ...target }: Target & {
  actions: ReviewAction[]; children?: ReactNode; missingMedia?: boolean; mediaCount?: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState<keyof typeof confirmations | null>(null);
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const preview = useRef<HTMLDivElement>(null);
  const [imageError, setImageError] = useState(false);
  const decisions = actions.filter(isDecision);
  const otherActions = actions.filter(action => !isDecision(action));

  // Signed URLs may be renewed by PrivateMediaImage. A generic fallback is not a submitted image.
  function checkImages() {
    if (!mediaCount || !preview.current) return true;
    const images = preview.current.querySelectorAll<HTMLImageElement>('img:not([src="/images/workspace-atmosphere.png"])');
    const ready = images.length === mediaCount && Array.from(images).every(image => image.complete && image.naturalWidth > 0);
    setImageError(!ready);
    return ready;
  }

  function reset() {
    setSelected(null);
    setNote("");
    setConfirmed(false);
    setError("");
  }

  function submit(action: ReviewAction) {
    if (pending || (action === "approve" && (missingMedia || !checkImages()))) return;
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

  function actionButton(action: ReviewAction) {
    return <Button key={action} type="button" size={isDecision(action) ? "md" : "sm"}
      disabled={pending || (action === "approve" && (missingMedia || imageError))}
      variant={action === "approve" || action === "resolve" ? "primary" : "outline"}
      className={action === "approve" ? styles.approve : action === "reject" ? styles.reject :
        action === "suspend" ? "text-danger" : undefined}
      onClick={() => {
        if (action === "approve" || action === "feature" || action === "unfeature") submit(action);
        else { setError(""); setSelected(action); }
      }}>{labels[action]}</Button>;
  }

  return <>
    <div ref={preview} onErrorCapture={() => setImageError(true)}
      onLoadCapture={() => { if (imageError) checkImages(); }}>{children}</div>
    {imageError && !missingMedia && <p role="alert" className={styles.warning}>
      Not all submitted images loaded. Refresh to check them before approval.
    </p>}
    {actions.length > 0 && <footer className={styles.controls}>
      {selected ? <form className="grid max-w-2xl gap-3" onSubmit={event => {
        event.preventDefault();
        submit(selected);
      }}>
        <strong>{labels[selected]}</strong>
        {selected === "requestChanges" && <p>Tell the builder what to change before resubmitting.</p>}
        {selected === "reject" && <p>Explain why this submission cannot be approved.</p>}
        {target.isUpdate && isDecision(selected) && <p>The current listing will stay live.</p>}
        {selected === "restore" && <p>This restores private and unlisted releases. Public builds need a new review before they become available again.</p>}
        <label className="grid gap-1">
          Review note (5-500 characters){selected !== "resolve" && " · Visible to the builder"}
          <Textarea aria-label="Review note" autoFocus required minLength={5} maxLength={500} disabled={pending}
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
      </form> : <>
        {decisions.length > 0 && <div role="group" aria-label="Review decision" className={styles.decisions}>
          {decisions.map(actionButton)}
        </div>}
        {otherActions.length > 0 && <div role="group" aria-label="Other moderation actions" className={styles.otherActions}>
          {otherActions.map(actionButton)}
        </div>}
      </>}
      {pending && <p role="status">Saving...</p>}
      {error && <p role="alert" className="text-danger">{error}</p>}
    </footer>}
  </>;
}
