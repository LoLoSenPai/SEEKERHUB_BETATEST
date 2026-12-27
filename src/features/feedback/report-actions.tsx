"use client";

import type { FeedbackStatus } from "@prisma/client";
import { Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Button } from "@/src/components/ui/button";
import { Label } from "@/src/components/ui/label";
import { Select } from "@/src/components/ui/select";
import { Textarea } from "@/src/components/ui/textarea";
import { buildLabel, statusLabels, type TargetBuild } from "./feedback";
import type { RetestCheck } from "./retest-access";

function useReportAction(id: string) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  function submit(action: "read" | "builder-read" | "messages" | "update" | "retest" | "notifications",
    body: object, onSuccess?: () => void) {
    if (pending) return;
    setError("");
    setSaved(false);
    startTransition(async () => {
      try {
        const response = await fetch("/api/feedback/" + id + (action === "update" ? "" : "/" + action), {
          method: action === "update" || action === "notifications" ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!response.ok) {
          const payload = await response.json();
          setError(payload.error ?? "Unable to save. Please try again.");
          return;
        }
        onSuccess?.();
        setSaved(true);
        router.refresh();
      } catch {
        setError("Unable to save. Check your connection and try again.");
      }
    });
  }
  return { submit, error, pending, saved, clearSaved: () => setSaved(false) };
}

export function MarkReplyRead(props: { id: string; repliedAt: string } | { id: string; testerRepliedAt: string }) {
  const { submit, pending, error } = useReportAction(props.id);
  return (
    <div>
      <Button type="button" variant="outline" disabled={pending} onClick={() => "testerRepliedAt" in props
        ? submit("builder-read", { testerRepliedAt: props.testerRepliedAt })
        : submit("read", { repliedAt: props.repliedAt })}>
        {pending ? "Saving..." : "Mark as read"}
      </Button>
      {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
    </div>
  );
}

export function AcceptRetest({ id, releaseId }: { id: string; releaseId: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState(false);
  const router = useRouter();
  return <div>
    <p className="mb-2 text-sm">The publisher invited you to test one new build. Its access checks still apply.</p>
    <Button disabled={pending} onClick={() => start(async () => {
      setError(false);
      try {
        const result = await fetch("/api/feedback/" + id + "/access", {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ releaseId }),
        });
        if (!result.ok) throw new Error();
        router.push("/tester/releases/" + releaseId);
        router.refresh();
      } catch {
        setError(true);
      }
    })}>{pending ? "Checking access..." : "Accept retest invitation"}</Button>
    {error && <p role="alert" className="text-sm text-danger">Unable to open this build. Refresh to check your access.</p>}
  </div>;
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

function ReplyField({ id, draft, setDraft, sendReply }: {
  id: string;
  draft: string;
  setDraft: (value: string) => void;
  sendReply?: () => void;
}) {
  const builder = Boolean(sendReply);
  return (
    <div className="grid min-w-0 gap-2">
      <Label className="text-lg font-bold tracking-tight" htmlFor={id + "-reply"}>
        {builder ? "Reply to tester" : "Reply to publisher"}
      </Label>
      <Textarea id={id + "-reply"} name={builder ? "builderReply" : "body"} maxLength={2000}
        className="min-h-24 rounded-xl text-base" required={!builder} value={draft}
        onChange={({ currentTarget }) => {
          setDraft(currentTarget.value);
          currentTarget.setCustomValidity(currentTarget.value && !currentTarget.value.trim()
            ? "Write a reply or remove the spaces." : "");
        }}
        aria-describedby={id + "-help"}
        placeholder={builder ? "What changed or what should they try next?" : "Share more details or ask a question."} />
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p id={id + "-help"} className="min-w-0 flex-1 basis-44 text-xs leading-5 text-muted-foreground">
          {builder && "Saving an update or requesting a retest also sends your reply. "}
          {draft.length} / 2000 characters
        </p>
        <Button type={builder ? "button" : "submit"} onClick={sendReply} disabled={!draft.trim()}>
          <Send aria-hidden="true" size={18} />Send reply
        </Button>
      </div>
    </div>
  );
}

// A refresh from a different thread can replace props while this editor stays mounted.
export function useDraftRevision(updatedAt: string) {
  const [base, setBase] = useState<string>();
  return {
    revision: base ?? updatedAt,
    stale: base !== undefined && base !== updatedAt,
    begin: () => setBase(previous => previous ?? updatedAt),
    review: () => setBase(updatedAt),
    reset: () => setBase(undefined),
  };
}

function DraftWarning({ onReview }: { onReview: () => void }) {
  return <div role="alert" className="space-y-2 text-sm">
    <p>This report changed. Review the latest update before sending. Your text will be kept.</p>
    <Button type="button" variant="outline" onClick={onReview}>Use latest report</Button>
  </div>;
}

export function TesterReplyForm({ id, updatedAt }: { id: string; updatedAt: string }) {
  const { submit, pending, error, saved, clearSaved } = useReportAction(id);
  const [draft, setDraft] = useState("");
  const lock = useDraftRevision(updatedAt);
  return (
    <form onChange={() => { clearSaved(); lock.begin(); }} onSubmit={event => {
      event.preventDefault();
      const body = draft.trim();
      if (!lock.stale && body && body.length <= 2000) submit("messages", { body, updatedAt: lock.revision }, () => {
        setDraft("");
        lock.reset();
      });
    }}>
      {lock.stale && <DraftWarning onReview={lock.review} />}
      <fieldset disabled={pending || lock.stale} className="min-w-0">
        <ReplyField id={id} draft={draft} setDraft={setDraft} />
      </fieldset>
      {pending && <p role="status" className="text-sm">Sending...</p>}
      {saved && !pending && <p role="status" className="text-sm">Reply sent.</p>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </form>
  );
}

export function BuilderReplyForm({ id, status, targetReleaseId, updatedAt, builds }: {
  id: string;
  status: FeedbackStatus;
  targetReleaseId: string | null;
  updatedAt: string;
  builds: TargetBuild[];
}) {
  const { submit, pending, error, saved, clearSaved } = useReportAction(id);
  const lock = useDraftRevision(updatedAt);
  const [retestError, setRetestError] = useState(false);
  const [draft, setDraft] = useState("");
  const [statusDraft, setStatusDraft] = useState<FeedbackStatus>();
  const [targetDraft, setTargetDraft] = useState<string>();
  const target = targetDraft ?? targetReleaseId ?? "";
  const [inviteFor, setInviteFor] = useState<string>();
  const [check, setCheck] = useState<{ target: string; updatedAt: string; access: RetestCheck }>();
  const access = check?.target === target && check.updatedAt === updatedAt ? check.access : null;
  const cannotRetest = Boolean(target && (!access || access.kind === "blocked"));
  useEffect(() => {
    if (!target) return;
    const controller = new AbortController();
    void fetch("/api/feedback/" + id + "/access?target=" + encodeURIComponent(target), {
      signal: controller.signal, cache: "no-store",
    }).then(async response => {
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (!controller.signal.aborted) setCheck({ target, updatedAt, access: result });
    }).catch(() => {
      if (!controller.signal.aborted) setCheck({ target, updatedAt,
        access: { kind: "blocked", message: "Could not check access. Select the build again." },
      });
    });
    return () => controller.abort();
  }, [target, id, updatedAt]);

  function sendReply() {
    if (lock.stale) return;
    submit("update", {
      updatedAt: lock.revision, status, builderReply: draft.trim(), appendReply: true,
    }, () => {
      setDraft("");
      if (statusDraft === undefined && targetDraft === undefined && !inviteFor) lock.reset();
    });
  }

  function resetSelections() {
    setStatusDraft(undefined);
    setTargetDraft(undefined);
    setInviteFor(undefined);
    setRetestError(false);
  }

  function save(form: HTMLFormElement, retest: boolean) {
    if (lock.stale) return;
    const nextStatus = retest ? "READY_TO_RETEST" : statusDraft ?? status;
    const build = builds.find(item => item.id === target);
    if (nextStatus === "READY_TO_RETEST" && !build) {
      setRetestError(true);
      form.querySelector("select")?.focus();
      return;
    }
    setRetestError(false);
    submit("update", {
      updatedAt: lock.revision,
      status: nextStatus,
      targetReleaseId: build?.id ?? (targetReleaseId ? null : undefined),
      targetVersionCode: build?.versionCode,
      offerInvite: nextStatus === "READY_TO_RETEST" && access?.kind === "invite" && inviteFor === target,
      builderReply: draft.trim() || undefined,
      appendReply: Boolean(draft.trim()),
    }, () => {
      setDraft("");
      resetSelections();
      lock.reset();
    });
  }

  return (
    <section aria-label="Reply or update status" className="mt-5 border-t border-border pt-1">
      <form className="mt-3" onChange={() => { lock.begin(); clearSaved(); setRetestError(false); }} onSubmit={(event) => {
        event.preventDefault();
        if (event.currentTarget.querySelector("details[open]")) save(event.currentTarget, false);
      }}>
        {lock.stale && <DraftWarning onReview={() => { resetSelections(); lock.review(); }} />}
        <fieldset disabled={pending || lock.stale} className="grid min-w-0 gap-4">
          <ReplyField id={id} draft={draft} setDraft={setDraft} sendReply={sendReply} />
          {pending && <p role="status" className="text-sm">Saving...</p>}
          {saved && !pending && <p className="text-sm" role="status">Update saved.</p>}
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <div className="flex min-w-0 flex-wrap items-end gap-3">
            <div className="grid min-w-0 flex-1 basis-44 gap-2">
              <Label htmlFor={id + "-version"}>Target release</Label>
              <Select id={id + "-version"} name="targetReleaseId" value={target} onChange={event => {
                setTargetDraft(event.target.value);
                setCheck(undefined);
                setInviteFor(undefined);
              }}>
                <option value="">Select a release</option>
                {builds.map(build => <option key={build.id} value={build.id}>{buildLabel(build)}</option>)}
              </Select>
            </div>
            <Button type="button" variant="outline" disabled={cannotRetest} onClick={event => {
              const form = event.currentTarget.form;
              if (form?.reportValidity()) save(form, true);
            }}>
              Request retest
            </Button>
          </div>
          {target && <div className="grid gap-2 text-sm">
            <p role="status">{access?.message ?? "Checking this tester's access..."}</p>
            {access?.kind === "invite" && <label className="flex items-center gap-2 font-semibold">
              <input type="checkbox" className="size-5 shrink-0 accent-primary" name="offerInvite"
                checked={inviteFor === target} onChange={event => setInviteFor(event.target.checked ? target : undefined)} />
              Include a personal invitation to this build
            </label>}
          </div>}
          {retestError && <p role="alert" className="text-sm text-danger">Select a published release to request a retest.</p>}
          <details>
            <summary className="cursor-pointer py-2 text-sm font-semibold">Reply or update status</summary>
            <div className="flex min-w-0 flex-wrap items-end gap-3">
              <div className="grid min-w-0 flex-1 basis-40 gap-2">
                <Label htmlFor={id + "-status"}>Status</Label>
                <Select id={id + "-status"} name="status" value={statusDraft ?? status}
                  onChange={event => setStatusDraft(event.target.value as FeedbackStatus)}>
                  {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
              </div>
              <Button type="submit" disabled={(statusDraft ?? status) === "READY_TO_RETEST" && cannotRetest}>
                Save update
              </Button>
            </div>
          </details>
        </fieldset>
      </form>
    </section>
  );
}
