"use client";

import type { FeedbackStatus } from "@prisma/client";
import { Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { Select } from "@/src/components/ui/select";
import { Textarea } from "@/src/components/ui/textarea";
import { statusLabels } from "./feedback";

function useReportAction(id: string) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  function submit(action: "read" | "update", body: object) {
    if (pending) return;
    setError("");
    setSaved(false);
    startTransition(async () => {
      try {
        const response = await fetch("/api/feedback/" + id + (action === "read" ? "/read" : ""), {
          method: action === "read" ? "POST" : "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!response.ok) {
          const payload = await response.json();
          setError(payload.error ?? "Unable to save. Please try again.");
          return;
        }
        setSaved(true);
        router.refresh();
      } catch {
        setError("Unable to save. Check your connection and try again.");
      }
    });
  }
  return { submit, error, pending, saved, clearSaved: () => setSaved(false) };
}

export function MarkReplyRead({ id, repliedAt }: { id: string; repliedAt: string }) {
  const { submit, pending, error } = useReportAction(id);
  return (
    <div>
      <Button type="button" variant="outline" disabled={pending} onClick={() => submit("read", { repliedAt })}>
        {pending ? "Saving..." : "Mark as read"}
      </Button>
      {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
    </div>
  );
}

export function BuilderReplyForm({ id, status, targetVersion, builderReply, updatedAt, versionList }: {
  id: string;
  status: FeedbackStatus;
  targetVersion: string | null;
  builderReply: string | null;
  updatedAt: string;
  versionList?: string;
}) {
  const { submit, pending, error, saved, clearSaved } = useReportAction(id);
  const [retestError, setRetestError] = useState(false);

  function save(form: HTMLFormElement, retest: boolean) {
    const data = new FormData(form);
    const reply = String(data.get("builderReply") ?? "");
    if (retest && (!reply.trim() || reply.trim() === builderReply)) {
      setRetestError(true);
      form.querySelector("textarea")?.focus();
      return;
    }
    setRetestError(false);
    submit("update", {
      updatedAt,
      status: retest ? "READY_TO_RETEST" : data.get("status"),
      targetVersion: data.get("targetVersion"),
      builderReply: reply || undefined,
    });
  }

  const update = (
    <div className="flex min-w-0 flex-wrap items-end gap-3">
      <div className="grid min-w-0 flex-1 basis-40 gap-2">
        <Label htmlFor={id + "-status"}>Status</Label>
        <Select id={id + "-status"} name="status" defaultValue={status}>
          {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
      </div>
      <Button type="submit">{pending ? "Saving..." : "Save update"}</Button>
    </div>
  );
  const form = (
      <form className="mt-3" onChange={() => { clearSaved(); setRetestError(false); }} onSubmit={(event) => {
        event.preventDefault();
        if (!versionList || event.currentTarget.querySelector("details[open]")) save(event.currentTarget, false);
      }}>
        <fieldset key={updatedAt} disabled={pending} className="grid min-w-0 gap-4">
          <div className="grid gap-2">
            <Label className={versionList ? "text-xl font-bold tracking-tight" : undefined} htmlFor={id + "-reply"}>Reply to tester</Label>
            <Textarea id={id + "-reply"} name="builderReply" maxLength={2000} defaultValue={builderReply ?? ""}
              className={versionList ? "min-h-24 rounded-xl text-base" : undefined}
              onChange={({ currentTarget }) => currentTarget.setCustomValidity(
                currentTarget.value && !currentTarget.value.trim() ? "Write a reply or remove the spaces." : "",
              )}
              required={Boolean(builderReply)} aria-describedby={id + "-help"} placeholder="What changed or what should they try next?" />
            <p id={id + "-help"} className="text-xs leading-5 text-muted-foreground">
              {builderReply ? "Editing replaces your previous reply." : "Status updates can be sent without a reply."} Only new or edited replies notify the tester in the app.
            </p>
          </div>
          <div className="flex min-w-0 flex-wrap items-end gap-3">
            <div className="grid min-w-0 basis-40 gap-2">
              <Label htmlFor={id + "-version"}>Version (optional)</Label>
              <Input id={id + "-version"} name="targetVersion" list={versionList} defaultValue={targetVersion ?? ""}
                maxLength={32} placeholder="e.g. 1.2.0" />
            </div>
            {versionList && <Button type="button" title="Set status to Ready to retest and send your reply"
              onClick={event => {
                const form = event.currentTarget.form;
                if (form?.reportValidity()) save(form, true);
              }}>
              <Send aria-hidden="true" size={18} />{pending ? "Saving..." : "Request retest"}
            </Button>}
          </div>
          {versionList ? <details>
            <summary className="cursor-pointer py-2 text-sm font-semibold">Reply or update status</summary>
            {update}
          </details> : update}
          {retestError ? <p role="alert" className="order-3 text-sm text-danger">Write a new or edited reply to request a retest.</p> :
            saved && !pending ? <p className="order-3 text-sm" role="status">Update saved.</p> : null}
          {error ? <p role="alert" className="order-3 text-sm text-danger">{error}</p> : null}
        </fieldset>
      </form>
  );
  if (versionList) return <section aria-label="Reply or update status" className="mt-5 border-t border-border pt-1">
    {form}
  </section>;
  return (
    <details className="border-t border-border pt-3">
      <summary className="cursor-pointer py-2 text-sm font-semibold text-brand">Reply or update status</summary>
      {form}
    </details>
  );
}
