"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, ListPlus, Loader2, UploadCloud } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import { Card } from "@/src/components/ui/card";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { Textarea } from "@/src/components/ui/textarea";
import { cn, formatBytes } from "@/src/lib/utils";
import { ReleaseAudience } from "./release-audience";
import { InviteExplanation, ReleasePreview, requirements } from "./release-preview";
import {
  apkError, appendTestTask, audienceFromPolicy, capacityError, checkNotes, initialLink,
  needsConfirmation, policyFor, preparePublication,
  type Audience, type Group, type Limits, type PreviousRelease,
} from "./release-wizard";
import { createPublication, type Stage } from "./upload-publication";
import type { PublishReleaseInput } from "./publish-input";

const steps = ["APK", "Release notes", "Audience", "Share"];
const headings = ["Choose your build", "Guide your testers", "Choose who can test", "Review before publishing"];

export function ReleaseUploadForm({ projectId, projectSlug, projectName, packageName, previous, groups, limits }: {
  projectId: string;
  projectSlug: string;
  projectName: string;
  packageName: string | null;
  previous: PreviousRelease | null;
  groups: Group[];
  limits: Limits;
}) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const attempt = useRef<ReturnType<typeof createPublication> | null>(null);
  const [step, setStep] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [notes, setNotes] = useState("");
  const [audience, setAudience] = useState<Audience | null>(() => previous ? null : audienceFromPolicy());
  const [link, setLink] = useState(initialLink);
  const [review, setReview] = useState<PublishReleaseInput | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [stage, setStage] = useState<Stage | null>(null);
  const [progress, setProgress] = useState(0);
  const [retry, setRetry] = useState<"validation" | "publication" | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const blocked = capacityError(limits);
  const fileError = file ? apkError(file, limits) : blocked;
  const busy = stage !== null;
  const needsConsent = review && needsConfirmation(previous, review);

  function moveTo(next: number) {
    setError("");
    setConfirmed(false);
    if (next !== 3) setReview(null);
    setStep(next);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      form.current?.scrollIntoView({ block: "start" });
    });
  }

  function next() {
    try {
      if (step === 0 && (!file || fileError)) return;
      if (step === 1) checkNotes(notes);
      if (step === 2) {
        if (!audience) throw new Error("Reuse the previous rules or choose a new audience.");
        setReview(preparePublication(notes, audience, link, groups));
      }
      moveTo(step + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Check the release details.");
    }
  }

  function addTask() {
    const updated = appendTestTask(notes);
    if (updated.length > 8_000) return;
    // Keep focus in the tap handler for mobile keyboards, after React commits the marker.
    flushSync(() => {
      setNotes(updated);
      setError("");
    });
    const field = form.current?.elements.namedItem("changelog");
    if (field instanceof HTMLTextAreaElement) {
      field.focus();
      field.setSelectionRange(updated.length, updated.length);
      field.scrollTop = field.scrollHeight;
    }
  }

  async function publish() {
    if (busy || step !== 3 || !review || !file || (needsConsent && !confirmed)) return;
    setError("");
    try {
      if (!attempt.current) {
        const invalid = apkError(file, limits);
        if (invalid) throw new Error(invalid);
        if (review.invitation.expiresAt && Date.parse(review.invitation.expiresAt) <= Date.now()) {
          throw new Error("This link has expired. Go back and choose a future date.");
        }
        attempt.current = createPublication(projectId, file, review);
      }
      const destination = await attempt.current.run((status, percent) => {
        setStage(status);
        setProgress(percent ?? 0);
      });
      if (destination) router.push(destination);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Publication failed. Please try again.");
      setStage(null);
      if (attempt.current?.releaseId) {
        setSavedId(attempt.current.releaseId);
        setRetry("publication");
      } else if (attempt.current?.sessionId) {
        setRetry("validation");
      } else {
        setRetry(null);
        attempt.current = null;
      }
    }
  }

  return <form ref={form} noValidate onSubmit={event => event.preventDefault()}
    className="grid min-w-0 scroll-mt-4 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,32%)] lg:grid-rows-[auto_1fr] lg:gap-6">
    <Card className="rounded-3xl p-4 sm:p-6">
      <ol aria-label="Release preparation" className="mb-6 grid grid-cols-4 gap-2 text-xs sm:text-sm">
        {steps.map((label, index) => <li key={label} aria-current={index === step ? "step" : undefined}
          className={cn("border-t-2 pt-3", index <= step ? "border-brand font-semibold" : "border-border text-muted-foreground")}>
          <span className={cn("mb-2 grid size-7 place-items-center rounded-full text-xs",
            index === step ? "bg-primary text-primary-foreground" : index < step ? "bg-brand/10 text-brand" : "bg-muted")}>
            {index < step ? <Check className="size-4" aria-label="Completed" /> : index + 1}
          </span>{label}
        </li>)}
      </ol>
      <h2 ref={heading} tabIndex={-1} className="mb-4 text-xl font-semibold tracking-tight focus:outline-none">{headings[step]}</h2>
      <fieldset hidden={step !== 0} disabled={busy || Boolean(retry)} className="min-w-0 space-y-4">
        <div className="grid min-w-0 gap-3 rounded-2xl border border-dashed border-brand/40 bg-brand/5 p-4 sm:p-6">
          <Input id="apk" name="apk" type="file" accept=".apk,application/vnd.android.package-archive,application/octet-stream"
            className="peer sr-only size-px p-0" disabled={Boolean(blocked)} onChange={event => {
              setFile(event.target.files?.[0] ?? null);
              setError("");
            }} />
          <Label htmlFor="apk" className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-3 rounded-xl text-center text-base font-bold text-brand hover:bg-brand/5 peer-disabled:cursor-not-allowed peer-disabled:opacity-60 peer-focus-visible:outline-2 peer-focus-visible:outline-brand">
            <UploadCloud className="size-8" aria-hidden="true" />Choose a signed Android APK
          </Label>
          <p className="text-sm">Up to <strong title={`${limits.effectiveBytes} bytes`}>{formatBytes(limits.effectiveBytes)}</strong> right now.
            {" "}Version and package are read from the APK after confirmation.</p>
          {file ? <p className="break-all text-sm font-semibold">{file.name} ({formatBytes(file.size)})</p> : null}
          {packageName ? <p className="break-all text-xs text-muted-foreground">Required package: {packageName}</p> : null}
          {fileError ? <p role="alert" className="text-sm text-danger">{fileError}</p> : null}
        </div>
        <div className="space-y-2 text-sm leading-6">
          <p><strong>{formatBytes(limits.maxApkBytes)}</strong> per APK · <strong>{formatBytes(limits.freeBytes)}</strong> free after reservations</p>
          <p className="text-muted-foreground">Checking the APK needs two copies. Temporary space is released after storage cleanup.</p>
          <p><strong>{limits.retained + limits.active} / {limits.maxStoredReleases}</strong> release slots used across all apps ({limits.active} uploads in progress)</p>
          <p className="text-muted-foreground">Drafts and archived builds count. Trashed builds count until purged after the 7-day retention period.</p>
        </div>
        <details className="text-sm text-muted-foreground">
          <summary className="cursor-pointer font-medium text-foreground">Which file should I use?</summary>
          <p className="mt-2 leading-6">Use a signed release APK, not a ZIP or AAB. We check the archive, manifest and signature marker, not malware or the full signature.</p>
        </details>
      </fieldset>
      {step === 1 ? <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor="release-notes">What to test</Label>
          <Button type="button" variant="outline" size="sm" onClick={addTask} disabled={appendTestTask(notes).length > 8_000}>
            <ListPlus className="size-4" aria-hidden="true" />Add test task
          </Button>
        </div>
        <p id="notes-help" className="text-sm leading-6 text-muted-foreground">Describe what changed and what to try. For an optional checklist, start each task with <code className="whitespace-pre rounded bg-muted px-1">- [ ] </code> (including the space).</p>
        <Textarea id="release-notes" name="changelog" required maxLength={8000} value={notes} aria-describedby="notes-help"
          onChange={event => { setNotes(event.target.value); setError(""); }}
          placeholder={"What's new\n\n- [ ] Complete sign-in\n- [ ] Reopen the app\n\nKnown issues"} className="min-h-56" />
        <p className="text-right text-xs text-muted-foreground">{notes.length} / 8,000</p>
      </div> : null}
      {step === 2 ? <ReleaseAudience previous={previous} groups={groups} audience={audience} link={link}
        onAudience={value => { setAudience(value); setError(""); }} onLink={value => { setLink(value); setError(""); }} /> : null}
      {review && file ? <section aria-label="Review before publication" className="space-y-4 text-sm leading-6 [overflow-wrap:anywhere]">
        <p>We will upload and check this APK, then publish it automatically if it passes. No invitations are sent for you.</p>
        <dl className="space-y-3 rounded-2xl bg-muted/50 p-4 [&_dt]:font-semibold">
          <div><dt>Android APK</dt><dd>{file.name} ({formatBytes(file.size)})</dd></div>
          <div><dt>Access</dt><dd>{requirements(review.accessPolicy, groups).join(" + ")}</dd></div>
          {review.accessPolicy.walletAllowlist.length ? <div><dt>Allowed wallets</dt><dd className="max-h-32 overflow-auto whitespace-pre-line font-mono text-xs">{review.accessPolicy.walletAllowlist.join("\n")}</dd></div> : null}
          <div><dt>Older versions</dt><dd>{review.accessPolicy.allowPreviousReleases ? "Earlier published builds included if their own requirements are met." : "No additional access granted."}</dd></div>
          {review.invitation.scope === "existing" ? <div><dt>Existing app-wide access</dt><dd>No new link. Existing links keep their limits and expiry.</dd></div> : review.accessPolicy.requireInviteAcceptance ? <div>
            <dt>{review.invitation.scope === "project" ? "New project link" : "New version link"}</dt>
            <dd>{review.invitation.scope === "project" ? "This app, including future eligible versions" : review.accessPolicy.allowPreviousReleases ? "This release and eligible older builds" : "This release only"} · {review.invitation.maxUses ?? "Unlimited"} places · {review.invitation.expiresAt ? `Expires ${new Date(review.invitation.expiresAt).toLocaleString()}` : "No expiration"}</dd>
          </div> : <div><dt>Tester dashboard</dt><dd>No invite link will be created.</dd></div>}
        </dl>
        {previous && review.accessPolicy.requireInviteAcceptance ? <InviteExplanation /> : null}
        {needsConsent ? <label className="flex items-start gap-3 rounded-2xl border border-danger/40 p-4">
          <input type="checkbox" className="mt-1 size-4 shrink-0" name="confirmAudienceBroadening" checked={confirmed}
            disabled={busy || Boolean(retry)} onChange={event => setConfirmed(event.target.checked)} />
          I confirm these changes may give more testers access or include additional versions.
        </label> : null}
      </section> : null}
    </Card>
    <ReleasePreview projectName={projectName} file={file} notes={notes} groups={groups} link={link}
      policy={review?.accessPolicy ?? (audience ? policyFor(audience) : null)} review={Boolean(review)} />
    <div className={cn("min-w-0 space-y-3 lg:col-start-1", !review && "max-lg:row-start-2")}>
      {stage ? <div role="status" className="space-y-2 rounded-2xl bg-muted p-4 text-sm">
        <p>{stage === "reserving" ? "Reserving storage..." : stage === "uploading" ? `Uploading APK: ${progress}%` : stage === "validating" ? "Checking the APK and reading its version..." : "Publishing your release..."} Keep this page open.</p>
        <progress className="w-full accent-brand" max={100} value={stage === "uploading" ? progress : undefined} aria-label="APK upload progress" />
      </div> : null}
      {error ? <div role="alert" className="space-y-2 rounded-2xl border border-danger/30 p-4 text-sm">
        <p className="text-danger">{error}</p>
        {savedId ? <Link className="font-semibold underline" href={`/builder/apps/${projectSlug}/releases/${savedId}`}>Open saved release</Link> : null}
      </div> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {step > 0 && !retry ? <Button type="button" variant="secondary" disabled={busy} onClick={() => moveTo(step - 1)}>
          <ArrowLeft className="size-4" />Back
        </Button> : <span />}
        {step !== 3 ? <Button key="continue" type="button" onClick={next}
          disabled={(step === 0 && (!file || Boolean(fileError))) || (step === 2 && !audience)}>
          Continue<ArrowRight className="size-4" />
        </Button> : <Button key="publish" type="button" disabled={busy || Boolean(needsConsent && !confirmed)} onClick={publish}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          {busy ? "Publishing..." : retry === "publication" ? "Retry publication" : retry === "validation" ? "Retry APK validation" : "Upload and publish"}
        </Button>}
      </div>
    </div>
  </form>;
}
