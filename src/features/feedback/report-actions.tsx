"use client";

import type { FeedbackStatus } from "@prisma/client";
import { Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/src/components/ui/button";
import { Label } from "@/src/components/ui/label";
import { Select } from "@/src/components/ui/select";
import { Textarea } from "@/src/components/ui/textarea";
import { buildLabel, statusLabels, type TargetBuild } from "./feedback";

function useReportAction(id: string) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  function submit(action: "read" | "update" | "retest" | "notifications", body: object) {
    if (pending) return;
    setError("");
    setSaved(false);
    startTransition(async () => {
      try {
        const response = await fetch("/api/feedback/" + id + (action === "update" ? "" : "/" + action), {
          method: action === "read" || action === "retest" ? "POST" : "PATCH",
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

export function RetestActions({ id, releaseId, updatedAt }: { id: string; releaseId: string; updatedAt: string }) {
  const { submit, pending, error, saved } = useReportAction(id);
  return (
    <fieldset disabled={pending || saved} className="min-w-0 space-y-2">
      <legend className="mb-2 text-sm font-semibold">What happened when you tried this build?</legend>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => submit("retest", { releaseId, updatedAt, fixed: true })}>Fixed</Button>
        <Button type="button" variant="outline" onClick={() => submit("retest", { releaseId, updatedAt, fixed: false })}>
          Still happening
        </Button>
      </div>
      {pending && <p role="status" className="text-sm">Saving...</p>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </fieldset>
  );
}

export function DisableEmails({ id }: { id: string }) {
  const { submit, pending, error, saved } = useReportAction(id);
  return (
    <div className="text-sm">
      <button type="button" disabled={pending || saved} className="min-h-11 underline underline-offset-4"
        onClick={() => submit("notifications", { notifyByEmail: false })}>
        {pending ? "Saving..." : "Turn off emails for this report"}
      </button>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
  );
}

export function BuilderReplyForm({ id, status, targetReleaseId, builderReply, updatedAt, builds }: {
  id: string;
  status: FeedbackStatus;
  targetReleaseId: string | null;
  builderReply: string | null;
  updatedAt: string;
  builds: TargetBuild[];
}) {
  const { submit, pending, error, saved, clearSaved } = useReportAction(id);
  const [retestError, setRetestError] = useState(false);

  function save(form: HTMLFormElement, retest: boolean) {
    const data = new FormData(form);
    const nextStatus = retest ? "READY_TO_RETEST" : data.get("status");
    const build = builds.find(item => item.id === data.get("targetReleaseId"));
    if (nextStatus === "READY_TO_RETEST" && !build) {
      setRetestError(true);
      form.querySelector("select")?.focus();
      return;
    }
    setRetestError(false);
    submit("update", {
      updatedAt,
      status: nextStatus,
      targetReleaseId: build?.id ?? (targetReleaseId ? null : undefined),
      targetVersionCode: build?.versionCode,
      builderReply: data.get("builderReply") || undefined,
    });
  }

  return (
    <section aria-label="Reply or update status" className="mt-5 border-t border-border pt-1">
      <form className="mt-3" onChange={() => { clearSaved(); setRetestError(false); }} onSubmit={(event) => {
        event.preventDefault();
        if (event.currentTarget.querySelector("details[open]")) save(event.currentTarget, false);
      }}>
        <fieldset key={updatedAt} disabled={pending} className="grid min-w-0 gap-4">
          <div className="grid gap-2">
            <Label className="text-xl font-bold tracking-tight" htmlFor={id + "-reply"}>Reply to tester</Label>
            <Textarea id={id + "-reply"} name="builderReply" maxLength={2000} defaultValue={builderReply ?? ""}
              className="min-h-24 rounded-xl text-base"
              onChange={({ currentTarget }) => currentTarget.setCustomValidity(
                currentTarget.value && !currentTarget.value.trim() ? "Write a reply or remove the spaces." : "",
              )}
              required={Boolean(builderReply)} aria-describedby={id + "-help"} placeholder="What changed or what should they try next?" />
            <p id={id + "-help"} className="text-xs leading-5 text-muted-foreground">
              {builderReply ? "Editing replaces your previous reply." : "A reply is optional."} New or edited replies and retest requests notify the tester.
            </p>
          </div>
          <div className="flex min-w-0 flex-wrap items-end gap-3">
            <div className="grid min-w-0 flex-1 basis-44 gap-2">
              <Label htmlFor={id + "-version"}>Target release</Label>
              <Select id={id + "-version"} name="targetReleaseId" defaultValue={targetReleaseId ?? ""}>
                <option value="">Select a release</option>
                {builds.map(build => <option key={build.id} value={build.id}>{buildLabel(build)}</option>)}
              </Select>
            </div>
            <Button type="button" onClick={event => {
              const form = event.currentTarget.form;
              if (form?.reportValidity()) save(form, true);
            }}>
              <Send aria-hidden="true" size={18} />{pending ? "Saving..." : "Request retest"}
            </Button>
          </div>
          {retestError && <p role="alert" className="text-sm text-danger">Select a published release to request a retest.</p>}
          <details>
            <summary className="cursor-pointer py-2 text-sm font-semibold">Reply or update status</summary>
            <div className="flex min-w-0 flex-wrap items-end gap-3">
              <div className="grid min-w-0 flex-1 basis-40 gap-2">
                <Label htmlFor={id + "-status"}>Status</Label>
                <Select id={id + "-status"} name="status" defaultValue={status}>
                  {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
              </div>
              <Button type="submit">{pending ? "Saving..." : "Save update"}</Button>
            </div>
          </details>
          {saved && !pending && <p className="text-sm" role="status">Update saved.</p>}
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        </fieldset>
      </form>
    </section>
  );
}
