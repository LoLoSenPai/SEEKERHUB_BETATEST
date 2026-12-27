"use client";

import type { BetaCategory } from "@prisma/client";
import { Globe, Link2, LockKeyhole } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { Button } from "@/src/components/ui/button";
import { DialogPanel } from "@/src/components/ui/dialog-panel";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { localExpiry, type Distribution } from "@/src/features/releases/release-wizard";
import styles from "@/src/features/releases/release-audience.module.css";
import { ListingFields, type ListingDetails } from "./listing-fields";

type Mode = Distribution["mode"];
type Props = {
  releaseId: string;
  projectSlug: string;
  versionName: string;
  current: Mode;
  revision: string;
  publisherName: string;
  category: BetaCategory;
  testingFocus: string;
  maxSeats: number | null;
  closesAt: string | null;
  enrolled: number;
  requiresWallet: boolean;
  requiresSgt: boolean;
  restricted: boolean;
  needsSigner: boolean;
  androidDebugCertificate?: boolean;
};

const modes = [
  { id: "PRIVATE", label: "Private", icon: LockKeyhole, hint: "New testers need an invitation." },
  { id: "UNLISTED", label: "Unlisted", icon: Link2, hint: "Share a link. Hidden from Explore." },
  { id: "PUBLIC", label: "Public", icon: Globe, hint: "In Explore after admin approval." },
] as const;

const restriction = "This release uses a private group or wallet allowlist. Remove it under “Change who can access this release” before choosing Unlisted or Public.";

type Draft = { mode: Mode; details: ListingDetails; limit: string; expiry: string; consent: boolean };

export function prepareVisibilityChange(
  { current, revision, enrolled, restricted }: Pick<Props, "current" | "revision" | "enrolled" | "restricted">,
  { mode, details, limit, expiry, consent }: Draft,
) {
  if (mode === current) throw new Error("Choose a different visibility.");
  if (!consent) throw new Error("Confirm the visibility change first.");
  if (mode === "PRIVATE") return { mode, revision, consent };
  if (restricted) throw new Error(restriction);

  const publisherName = details.publisherName.trim();
  const testingFocus = details.testingFocus.trim();
  if (publisherName.length < 2 || publisherName.length > 64) throw new Error("Enter a public publisher name (2 to 64 characters).");
  if (!testingFocus || testingFocus.length > 500) throw new Error("Describe what to test (1 to 500 characters).");
  const maxSeats = limit === "" ? null : Number(limit);
  const minimum = Math.max(1, enrolled);
  if (maxSeats !== null && (!/^\d+$/.test(limit) || maxSeats < minimum || maxSeats > 10_000)) {
    throw new Error(enrolled > 10_000 ? "Leave tester places blank for unlimited enrollment."
      : `Choose between ${minimum} and 10,000 places or leave blank for unlimited enrollment.`);
  }
  const deadline = expiry ? new Date(expiry) : null;
  if (deadline && !(deadline.getTime() > Date.now())) throw new Error("Choose a future enrollment deadline or clear the date.");
  return {
    mode, revision, consent, details: { publisherName, testingFocus, category: details.category },
    maxSeats, closesAt: deadline?.toISOString() ?? null,
  };
}

export function ChangeVisibility(props: Props) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<Mode | null>(null);
  const [debugFound, setDebugFound] = useState(false);
  return <>
    <Button type="button" className="shrink-0 rounded-[10px] px-4 font-bold" aria-haspopup="dialog"
      aria-description={`Build ${props.versionName}`} onClick={() => { setOpen(true); setSaved(null); }}>
      Change visibility
    </Button>
    <span role="status" className="sr-only">
      {saved === props.current && (saved === "PUBLIC" ? "Submitted for review." : "Visibility updated.")}
    </span>
    {open && <VisibilityForm key={props.revision} {...props} androidDebugCertificate={debugFound || props.androidDebugCertificate}
      onDebug={() => setDebugFound(true)} onClose={mode => {
      setOpen(false);
      if (mode) setSaved(mode);
    }} />}
  </>;
}

function VisibilityForm(props: Props & { onClose: (mode?: Mode) => void; onDebug: () => void }) {
  const { current, restricted, enrolled, requiresWallet, requiresSgt, needsSigner, onClose } = props;
  const router = useRouter();
  const submitting = useRef(false);
  const id = useId();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({
    mode: current, consent: false, limit: props.maxSeats?.toString() ?? "", expiry: props.closesAt ?? "",
    details: { publisherName: props.publisherName, category: props.category, testingFocus: props.testingFocus },
  });
  const { mode, details, limit, expiry, consent } = draft;
  const changed = mode !== current;
  const listing = mode !== "PRIVATE";

  function edit(patch: Partial<Draft>) {
    setError(null);
    setDraft(previous => ({ ...previous, consent: false, ...patch }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || submitting.current) return;
    let body: string;
    try {
      body = JSON.stringify(prepareVisibilityChange(props, draft));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Check the listing details.");
      return;
    }
    setError(null);
    submitting.current = true;
    startTransition(async () => {
      try {
        const response = await fetch(`/api/releases/${encodeURIComponent(props.releaseId)}/visibility`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body,
        });
        const result = await response.json();
        if (response.status === 409 && result?.code === "APK_DEBUG_CERTIFICATE") {
          props.onDebug();
          edit({ mode: current });
          return;
        }
        if (!response.ok || result?.mode !== mode) {
          setError(typeof result?.error === "string" ? result.error : "Could not change visibility. Refresh and try again.");
          return;
        }
        startTransition(() => {
          router.refresh();
          onClose(mode);
        });
      } catch {
        setError("Could not confirm the change. Refresh to check the current visibility.");
      } finally {
        submitting.current = false;
      }
    });
  }

  return <DialogPanel title={`Visibility for build ${props.versionName}`} closeLabel="Close visibility settings"
    busy={pending} onDismiss={() => onClose()}>
    <form aria-label="Change visibility" aria-busy={pending} onSubmit={submit}
    className="min-w-0 space-y-4 p-4 text-sm sm:p-5">
      <fieldset className={styles.distribution} disabled={pending}>
        <legend className="sr-only">Who can find this build?</legend>
        <div className={styles.options}>
          {modes.map(({ id: value, label, icon: Icon, hint }) => <label key={value}
            className={`${styles.option} has-disabled:cursor-not-allowed has-disabled:opacity-55`}>
            <input type="radio" name="mode" value={value} aria-label={label} aria-describedby={`${id}-${value}`}
              checked={mode === value} disabled={(restricted && value !== "PRIVATE") || (value === "PUBLIC" && props.androidDebugCertificate)}
              onChange={() => edit({ mode: value })} />
            <Icon className="size-5 text-brand" aria-hidden="true" />
            <strong>{label}</strong>
            <span id={`${id}-${value}`} className="text-xs leading-5 text-muted-foreground">
              {current === value && <b className="text-brand">Current. </b>}{hint}
            </span>
          </label>)}
        </div>
      </fieldset>
      {restricted && <p className="rounded-xl bg-muted p-3 leading-5">{restriction}</p>}
      {props.androidDebugCertificate && <div role="alert" className="space-y-2 rounded-xl bg-muted p-3 leading-5">
        <p><strong>This APK uses an Android Debug certificate.</strong> Visibility is unchanged.
          You can test privately or by unlisted link. Explore requires a new build signed with your release key.</p>
        <Link prefetch={false} href={"/builder/apps/" + encodeURIComponent(props.projectSlug) + "/releases/new"}
          className="inline-block py-1 font-bold text-brand underline underline-offset-4">Upload a release-signed build</Link>
      </div>}
      <div className="space-y-1 text-sm leading-5 text-muted-foreground">
        <p>Your APK, statistics and existing tester access stay the same.</p>
        {current !== "PRIVATE" && <p><strong className="text-foreground">The old listing link will stop working.</strong>{" "}
          You can switch to Private even if testers have already joined.</p>}
      </div>
      {changed && <fieldset disabled={pending} className="min-w-0 space-y-4 border-t border-border pt-4">
        {listing && <>
          <div className="space-y-1 rounded-xl bg-brand-soft p-3 leading-5">
            <p><strong>Who can join: </strong>{requiresSgt ? "Testers with a linked wallet holding a verified Seeker Genesis Token."
              : requiresWallet ? "Testers with a linked Solana wallet." : "Android testers. No wallet needed."}</p>
            {mode === "PUBLIC" && <p><strong>Use your release key.</strong> The first approval locks this package to that signing certificate for all future builds, including private ones.</p>}
            {needsSigner && mode === "PUBLIC" && <p>We will recheck this APK before submitting it. Keep this window open.</p>}
            {current === "PRIVATE" && <p>Private invitations for this version will pause. Places already granted by invitation do not use the new enrollment limit.</p>}
          </div>
          <ListingFields details={details} onChange={value => edit({ details: value })} />
          <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr))]">
            <div className="grid min-w-0 content-start gap-2">
              <Label htmlFor={`${id}-limit`}>Tester places (optional)</Label>
              <Input id={`${id}-limit`} name="maxSeats" inputMode="numeric" placeholder="Unlimited" value={limit}
                aria-describedby={`${id}-places`} onChange={event => edit({ limit: event.target.value })} />
              <p id={`${id}-places`} className="text-xs leading-5 text-muted-foreground">
                {enrolled} already enrolled. {enrolled > 10_000 ? "Leave blank for unlimited places."
                  : `Enter ${Math.max(1, enrolled)} to 10,000 total or leave blank for unlimited places.`}
              </p>
            </div>
            <div className="grid min-w-0 content-start gap-2">
              <Label htmlFor={`${id}-expiry`}>Enrollment ends (optional)</Label>
              <Input id={`${id}-expiry`} name="closesAt" type="datetime-local" step="any" className="min-w-0 px-2"
                aria-describedby={`${id}-time`} value={localExpiry(expiry)} onChange={event => edit({ expiry: event.target.value })} />
              <p id={`${id}-time`} className="text-xs leading-5 text-muted-foreground">Local time. Leave blank for no deadline.</p>
            </div>
          </div>
        </>}
        <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-muted p-3 leading-5">
          <input type="checkbox" name="consent" required className="mt-0.5 size-4 shrink-0 accent-brand"
            checked={consent} aria-describedby={`${id}-impact`} aria-label="I confirm this change"
            onChange={event => edit({ consent: event.target.checked })} />
          <span><strong>I confirm this change.</strong>{" "}
            <span id={`${id}-impact`}>{mode === "PRIVATE"
              ? `Remove the listing and require invitations for new testers.${enrolled
                ? ` ${enrolled} enrolled ${enrolled === 1 ? "tester keeps" : "testers keep"} access.` : ""}`
              : mode === "PUBLIC"
                ? "I agree to submit the current app profile, media and listing details for admin review and publish them in Explore if approved."
                : "I agree to share the current app profile, media and listing details with anyone who has the link. They can forward it."}</span>
          </span>
        </label>
      </fieldset>}
      {error && <p role="alert" className="break-words text-danger">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => onClose()}>Cancel</Button>
        {changed && <Button type="submit" size="sm" disabled={pending || !consent}>
          {pending ? needsSigner && mode === "PUBLIC" ? "Checking APK..." : "Saving..." : mode === "PUBLIC" ? "Submit for review" : mode === "UNLISTED" ? "Create unlisted link" : "Make private"}
        </Button>}
      </div>
    </form>
  </DialogPanel>;
}
