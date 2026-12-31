"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, ListPlus, Loader2, UploadCloud } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import { Card } from "@/src/components/ui/card";
import { FileDropZone } from "@/src/components/ui/file-drop-zone";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { Textarea } from "@/src/components/ui/textarea";
import { cn, formatBytes } from "@/src/lib/utils";
import { ExistingTesters, ReleaseAudience } from "./release-audience";
import { BetaSummary, InviteExplanation, ReleasePreview, betaRequirement, requirements } from "./release-preview";
import {
  apkError, appendTestTask, audienceFromPolicy, capacityError, checkNotes, existingTesters, linkFromInvitation,
  betaPolicy, initialDistribution, needsConfirmation, policyFor, prepareBetaPublication, preparePublication,
  type AppWideCounts, type Audience, type BetaDraft, type Group, type Limits, type Policy, type PreviousRelease,
} from "./release-wizard";
import { createPublication, publishDraft, ReplaceApkError, type Stage, VersionCodeConflict } from "./upload-publication";
import type { PublishReleaseInput } from "./publish-input";

const steps = ["APK", "Release notes", "Audience", "Review"];
const headings = ["Choose your build", "Guide your testers", "Choose who can test", "Review before publishing"];

type SavedDraft = {
  id: string; version: string; notes: string; policy?: Policy; invitation?: PublishReleaseInput["invitation"];
  certificate?: "unknown" | "verified" | "debug";
};

export function ReleaseUploadForm({ projectId, projectSlug, projectName, packageName, previous, counts, groups, limits, draft,
  openBetasEnabled = false, publisherName }: {
  projectId: string;
  projectSlug: string;
  projectName: string;
  packageName: string | null;
  openBetasEnabled?: boolean;
  publisherName?: string | null;
  previous: PreviousRelease | null;
  counts: AppWideCounts;
  groups: Group[];
} & ({ limits: Limits; draft?: never } | { draft: SavedDraft; limits?: never })) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const attempt = useRef<ReturnType<typeof createPublication> | null>(null);
  const [step, setStep] = useState(draft ? 1 : 0);
  const [file, setFile] = useState<File | null>(null);
  const [notes, setNotes] = useState(draft?.notes ?? "");
  const [distribution, setDistribution] = useState(() => initialDistribution(publisherName, openBetasEnabled ? draft : undefined));
  const beta: BetaDraft | undefined = openBetasEnabled && distribution.mode !== "PRIVATE" ? {
    mode: distribution.mode, category: distribution.category, publisherName: distribution.publisherName, testingFocus: distribution.testingFocus,
  } : undefined;
  // Switching back to Private must never reuse the beta's invite-free policy or limits.
  const privateDraft = draft?.invitation?.beta ? undefined : draft;
  const [audience, setAudience] = useState<Audience | null>(() =>
    privateDraft?.policy || !previous?.policy ? audienceFromPolicy(privateDraft?.policy) : null);
  const [link, setLink] = useState(() => linkFromInvitation(privateDraft?.invitation));
  const [review, setReview] = useState<PublishReleaseInput | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [emptyConfirmed, setEmptyConfirmed] = useState(false);
  const draftInFlight = useRef(false);
  const [error, setError] = useState("");
  const [stage, setStage] = useState<Stage | "verifying" | null>(null);
  const [checked, setChecked] = useState<"verified" | "debug" | null>(null);
  const certificate = checked ?? draft?.certificate;
  const [progress, setProgress] = useState(0);
  const [retry, setRetry] = useState<"validation" | "publication" | null>(null);
  const [conflict, setConflict] = useState<VersionCodeConflict | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const blocked = limits ? capacityError(limits) : "";
  const fileError = file && limits ? apkError(file, limits) : blocked;
  const busy = stage !== null;
  const apkDisabled = step !== 0 || busy || Boolean(retry || blocked);
  const needsConsent = review && needsConfirmation(previous, review);
  const reviewedBeta = review?.invitation.beta;
  const submittingForReview = reviewedBeta?.mode === "PUBLIC";
  const matching = review?.invitation.scope === "existing" ? existingTesters(counts, review.accessPolicy.testerGroupId) : null;
  const awaitingConfirmation = (needsConsent && !confirmed) || (matching === 0 && !emptyConfirmed) || (reviewedBeta && !openBetasEnabled)
    || (draft && submittingForReview && certificate !== "verified");
  const publishLabel = submittingForReview ? (draft ? "Submit for admin review" : "Upload and submit for review")
    : reviewedBeta ? (draft ? "Publish unlisted beta" : "Upload and publish unlisted")
    : !draft ? "Upload and publish" : matching !== null ? "Publish without a new link"
    : review?.accessPolicy.requireInviteAcceptance ? "Publish and create link" : "Publish for allowed wallets";
  const actionLabel = stage === "verifying" ? "Verifying..." : busy ? (submittingForReview ? "Submitting..." : "Publishing...")
    : retry === "publication" ? (submittingForReview ? "Retry submission" : "Retry publication")
    : retry === "validation" ? "Retry APK validation" : publishLabel;

  function chooseApk(files: FileList | null) {
    if (apkDisabled) return;
    const multiple = files && files.length > 1;
    setFile(multiple ? null : files?.[0] ?? null);
    setError(multiple ? "Choose one APK at a time." : "");
  }

  function replaceApk(message = "") {
    const input = form.current?.elements.namedItem("apk");
    if (input instanceof HTMLInputElement) input.value = "";
    attempt.current = null;
    setFile(null);
    setConflict(null);
    setRetry(null);
    moveTo(0);
    setError(message);
    router.refresh();
  }

  function moveTo(next: number) {
    setError("");
    setConfirmed(false);
    setEmptyConfirmed(false);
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
        if (beta) setReview(prepareBetaPublication(notes, distribution));
        else if (audience) setReview(preparePublication(notes, audience, link, groups));
        else throw new Error("Reuse the previous rules or choose a new audience.");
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

  async function verifySavedApk() {
    if (!draft || busy || draftInFlight.current) return;
    draftInFlight.current = true;
    setError("");
    setStage("verifying");
    try {
      const response = await fetch(`/api/releases/${draft.id}/verify`, { method: "POST" });
      const data = await response.json().catch(() => null);
      if (!response.ok || typeof data?.androidDebugCertificate !== "boolean") {
        throw new Error(data?.error ?? "Verification failed. Your draft is saved. Try again later.");
      }
      setChecked(data.androidDebugCertificate ? "debug" : "verified");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not verify the saved APK.");
    } finally {
      draftInFlight.current = false;
      setStage(null);
    }
  }

  async function publish() {
    if (busy || draftInFlight.current || step !== 3 || !review || awaitingConfirmation) return;
    setError("");
    const input = {
      ...review,
      confirmAudienceBroadening: Boolean(needsConsent && confirmed),
      confirmEmptyAudience: matching === 0 && emptyConfirmed,
    };
    try {
      if (draft) {
        draftInFlight.current = true;
        setStage("publishing");
        router.push(await publishDraft(draft.id, input));
        return;
      }
      if (!file) return;
      if (!attempt.current) {
        const invalid = apkError(file, limits);
        if (invalid) throw new Error(invalid);
        if (review.invitation.expiresAt && Date.parse(review.invitation.expiresAt) <= Date.now()) {
          throw new Error("This link has expired. Go back and choose a future date.");
        }
        attempt.current = createPublication(projectId, file, input);
      }
      const destination = await attempt.current.run((status, percent) => {
        setStage(status);
        setProgress(percent ?? 0);
      });
      if (destination) router.push(destination);
    } catch (cause) {
      setStage(null);
      if (cause instanceof ReplaceApkError) {
        replaceApk(cause.message);
        return;
      }
      if (draft) {
        draftInFlight.current = false;
        router.refresh();
      }
      setError(cause instanceof Error ? cause.message : "Publication failed. Please try again.");
      setConflict(cause instanceof VersionCodeConflict ? cause : null);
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

  return <form ref={form} noValidate onSubmit={event => {
    event.preventDefault();
    if (draft && step === 3) void publish();
  }} className={cn("grid min-w-0 scroll-mt-4 gap-4 lg:gap-6",
    !(draft && review) && "lg:grid-cols-[minmax(0,1fr)_minmax(16rem,32%)] lg:grid-rows-[auto_1fr]",
    draft && "[&_input]:scroll-mb-52 [&_select]:scroll-mb-52 [&_textarea]:scroll-mb-52 [&_summary]:scroll-mb-52")}>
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
      <h2 ref={heading} tabIndex={-1} className="mb-4 text-xl font-semibold tracking-tight focus:outline-none">
        {submittingForReview ? "Review before submitting" : headings[step]}
      </h2>
      {draft && beta?.mode === "PUBLIC" && <div className="mb-4 text-sm leading-6" aria-live="polite">
        {certificate === "verified" ? <p className="flex items-center gap-2 font-semibold text-success">
          <Check className="size-4" aria-hidden="true" />APK signature verified
        </p> : certificate === "debug" ? <p className="rounded-xl bg-warm p-3 text-warm-foreground">
          This APK uses an Android Debug certificate. Choose Private or Unlisted, or upload a new build signed with your release key for Explore.
        </p> : <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted p-4">
          <p className="min-w-0 flex-1 basis-52">Verify the signing certificate before submitting to Explore. This won&apos;t upload or publish anything.</p>
          <Button type="button" disabled={busy} onClick={verifySavedApk}>
            {stage === "verifying" ? <><Loader2 aria-hidden="true" className="size-4 animate-spin" />Verifying...</> : "Verify saved APK"}
          </Button>
        </div>}
      </div>}
      {limits ? <fieldset hidden={step !== 0} disabled={busy || Boolean(retry)} className="min-w-0 space-y-4">
        {step === 0 && error ? <div role="alert" className="space-y-1 rounded-2xl border border-danger/30 p-4 text-sm">
          <p className="text-danger">{error}</p>
          {notes && <p>Choose another APK. Your notes and distribution settings are still here.</p>}
        </div> : null}
        <FileDropZone className="grid min-w-0 gap-3 rounded-2xl border border-dashed border-brand/40 bg-brand/5 p-4 sm:p-6"
          disabled={apkDisabled} onFiles={files => {
            const input = form.current?.elements.namedItem("apk");
            if (input instanceof HTMLInputElement) {
              if (files.length === 1) input.files = files;
              else input.value = "";
            }
            chooseApk(files);
          }}>
          <Input id="apk" name="apk" type="file" accept=".apk,application/vnd.android.package-archive,application/octet-stream"
            className="peer sr-only size-px p-0" disabled={Boolean(blocked)} onChange={event => chooseApk(event.currentTarget.files)} />
          <Label htmlFor="apk" className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-3 rounded-xl text-center text-base font-bold text-brand hover:bg-brand/5 peer-disabled:cursor-not-allowed peer-disabled:opacity-60 peer-focus-visible:outline-2 peer-focus-visible:outline-brand">
            <UploadCloud className="size-8" aria-hidden="true" />Choose a signed Android APK
          </Label>
          <p className="text-sm">Or drop one APK here. Up to <strong title={`${limits.effectiveBytes} bytes`}>{formatBytes(limits.effectiveBytes)}</strong> right now.
            {" "}Version and package are read from the APK after confirmation.</p>
          {file ? <p className="break-all text-sm font-semibold">{file.name} ({formatBytes(file.size)})</p> : null}
          {packageName ? <p className="break-all text-xs text-muted-foreground">Required package: {packageName}</p> : null}
          {fileError ? <p role="alert" className="text-sm text-danger">{fileError}</p> : null}
        </FileDropZone>
        <div className="space-y-2 text-sm leading-6">
          <p><strong>{formatBytes(limits.maxApkBytes)}</strong> per APK · <strong>{formatBytes(limits.freeBytes)}</strong> free after reservations</p>
          <p className="text-muted-foreground">Checking the APK needs two copies. Temporary space is released after storage cleanup.</p>
          <p><strong>{limits.retained + limits.active} / {limits.maxStoredReleases}</strong> release slots used across all apps ({limits.active} uploads in progress)</p>
          <p className="text-muted-foreground">Drafts and archived builds count. Trashed builds count until purged after the 7-day retention period.</p>
        </div>
        <details className="text-sm text-muted-foreground">
          <summary className="cursor-pointer font-medium text-foreground">Which file should I use?</summary>
          <p className="mt-2 leading-6">Use a signed release APK, not a ZIP or AAB. APK checks are not a malware scan.
            {openBetasEnabled && " Public betas require a verified APK signer."}</p>
        </details>
      </fieldset> : <p className="mb-4 text-sm text-muted-foreground">APK checked and saved privately. Changes here are not saved until you publish.</p>}
      {step === 1 || draft ? <div hidden={step !== 1} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor="release-notes">{draft ? `What should testers try in v${draft.version}?` : "What to test"}</Label>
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
      {step === 2 ? <ReleaseAudience previous={previous} counts={counts} groups={groups} audience={audience} link={link}
        distribution={openBetasEnabled ? distribution : undefined}
        onDistribution={value => { setDistribution(value); setError(""); }}
        onAudience={value => { setAudience(value); setError(""); }} onLink={value => { setLink(value); setError(""); }} /> : null}
      {review && (file || draft) ? <section aria-label="Review before publication" className="space-y-4 text-sm leading-6 [overflow-wrap:anywhere]">
        {reviewedBeta ? <>
          <BetaSummary beta={reviewedBeta} />
          <p>{draft ? "Use the saved APK." : "We will upload and check this APK first."}{" "}
            {submittingForReview
              ? "A verified APK signer is required. Use your release key, not Android Debug. First approval locks this package to that key for future builds, including private ones."
              : "You will get a shareable link. Anyone can forward it, but the beta will not appear in Explore."}</p>
          {!openBetasEnabled && <p role="alert">This distribution option is no longer available. Go back and choose a private audience.</p>}
        </> : <p>{draft ? "Publish the saved APK with these settings." : "We will upload and check this APK, then publish it automatically if it passes."} No invitations are sent for you.</p>}
        <dl className="space-y-3 rounded-2xl bg-muted/50 p-4 [&_dt]:font-semibold">
          <div><dt>Android APK</dt><dd>{file ? `${file.name} (${formatBytes(file.size)})` : `v${draft?.version} · ${packageName ?? "Unknown package"}`}</dd></div>
          <div><dt>Access</dt><dd>{reviewedBeta ? betaRequirement(review.accessPolicy) : requirements(review.accessPolicy, groups).join(" + ")}</dd></div>
          {review.accessPolicy.walletAllowlist.length ? <div><dt>Allowed wallets</dt><dd className="max-h-32 overflow-auto whitespace-pre-line font-mono text-xs">{review.accessPolicy.walletAllowlist.join("\n")}</dd></div> : null}
          {!reviewedBeta && <div><dt>Older versions</dt><dd>{review.accessPolicy.allowPreviousReleases ? "Earlier published builds included if their own requirements are met." : "No additional access granted."}</dd></div>}
          {matching !== null ? <div><dt>Existing app-wide access</dt><dd>
            <ExistingTesters count={matching} grouped={Boolean(review.accessPolicy.testerGroupId)} />
            Existing links keep their limits and expiry.
          </dd></div> : reviewedBeta || review.accessPolicy.requireInviteAcceptance ? <div>
            <dt>{reviewedBeta ? "Enrollment without an invitation" : review.invitation.scope === "project" ? "New project link" : "New version link"}</dt>
            <dd>{review.invitation.scope === "project" ? "App-wide access to eligible versions only" : review.accessPolicy.allowPreviousReleases ? "This release and eligible older builds" : "This release only"} · {review.invitation.maxUses ?? "Unlimited"} {review.invitation.maxUses === 1 ? "place" : "places"} · {review.invitation.expiresAt ? `Expires ${new Date(review.invitation.expiresAt).toLocaleString()}` : "No expiration"}</dd>
          </div> : <div><dt>Tester dashboard</dt><dd>No invite link will be created.</dd></div>}
        </dl>
        {draft ? <div className="whitespace-pre-wrap break-words">{review.changelog}</div> : null}
        {previous && review.accessPolicy.requireInviteAcceptance ? <InviteExplanation /> : null}
        {matching === 0 ? <label className="flex items-start gap-3 rounded-2xl border border-danger/40 p-4">
          <input type="checkbox" className="mt-1 size-4 shrink-0" name="confirmEmptyAudience" checked={emptyConfirmed}
            disabled={busy || Boolean(retry)} onChange={event => setEmptyConfirmed(event.target.checked)} />
          I want to publish without a new link even though no existing app-wide testers match this audience.
        </label> : null}
        {needsConsent ? <label className="flex items-start gap-3 rounded-2xl border border-danger/40 p-4">
          <input type="checkbox" className="mt-1 size-4 shrink-0" name="confirmAudienceBroadening" checked={confirmed}
            disabled={busy || Boolean(retry)} onChange={event => setConfirmed(event.target.checked)} />
          {submittingForReview
            ? "I confirm anyone can discover this beta in Explore after approval and eligible testers can join without an invitation."
            : reviewedBeta ? "I confirm anyone with the link can share it and eligible testers can join without an invitation."
            : "I confirm these changes may give more testers access or include additional versions."}
        </label> : null}
      </section> : null}
    </Card>
    {draft && review ? null : <ReleasePreview projectName={projectName} file={file} notes={notes} groups={groups}
      beta={reviewedBeta ?? beta} link={beta ? distribution.link : link}
      policy={review?.accessPolicy ?? (beta ? betaPolicy(distribution.audience) : audience ? policyFor(audience) : null)} review={Boolean(review)} />}
    <div className={cn("min-w-0 space-y-3 lg:col-start-1", !review && "max-lg:row-start-2",
      draft && "sticky bottom-[calc(5rem+env(safe-area-inset-bottom))] z-10 rounded-2xl border border-border bg-card p-3 shadow-lg lg:bottom-3")}>
      {stage ? <div role="status" className="space-y-2 rounded-2xl bg-muted p-4 text-sm">
        <p>{stage === "verifying" ? "Verifying the saved APK..." : stage === "reserving" ? "Reserving storage..." : stage === "uploading" ? `Uploading APK: ${progress}%` : stage === "validating" ? "Checking the APK and reading its version..." : submittingForReview ? "Submitting for admin review..." : "Publishing your release..."} Keep this page open.</p>
        <progress className="w-full accent-brand" max={100} value={stage === "uploading" ? progress : undefined} aria-label={stage === "verifying" ? "APK verification progress" : "APK upload progress"} />
      </div> : null}
      {step !== 0 && error ? <div role="alert" className="space-y-2 rounded-2xl border border-danger/30 p-4 text-sm">
        <p className="text-danger">{error}</p>
        {conflict && <Link className="font-semibold underline" target="_blank" rel="noopener noreferrer"
          href={conflict.inTrash ? "/builder/trash" : `/builder/apps/${projectSlug}`}>
          {conflict.inTrash ? "Open Trash" : "Open Builds"} (new tab)
        </Link>}
        {savedId ? <Link className="font-semibold underline" href={`/builder/apps/${projectSlug}/releases/${savedId}`}>Open saved release</Link> : null}
      </div> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {conflict ? <Button type="button" variant={conflict.inTrash ? "secondary" : "primary"} disabled={busy} onClick={() => replaceApk()}>
          Choose another APK
        </Button> : step > (draft ? 1 : 0) && !retry ? <Button type="button" variant="secondary" disabled={busy} onClick={() => moveTo(step - 1)}>
          <ArrowLeft className="size-4" />Back
        </Button> : <span />}
        {step !== 3 ? <Button key="continue" type="button" onClick={next}
          disabled={busy || (step === 0 && (!file || Boolean(fileError))) || (step === 2 && !beta && !audience)}>
          {step === 2 && beta ? "Review beta" : "Continue"}<ArrowRight className="size-4" />
        </Button> : conflict && !conflict.inTrash ? null : <Button key="publish" className="h-auto min-h-11 max-w-full py-2" type={draft ? "submit" : "button"} disabled={busy || Boolean(awaitingConfirmation)} onClick={draft ? undefined : publish}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          {actionLabel}
        </Button>}
      </div>
    </div>
  </form>;
}
