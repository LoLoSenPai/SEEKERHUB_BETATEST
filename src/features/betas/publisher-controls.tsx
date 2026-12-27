"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/src/components/ui/button";
import { prepareListingDetails } from "@/src/features/releases/release-wizard";
import { ListingFields, type ListingDetails } from "./listing-fields";

const labels = {
  close: "Close enrollment",
  reopen: "Reopen enrollment",
};

type EnrollmentAction = keyof typeof labels;
type Editor = { initialDetails: ListingDetails; approved: boolean; rejected: boolean };

export function prepareListingUpdate(updatedAt: string, consent: boolean, details: ListingDetails) {
  if (!consent) throw new Error("Confirm the listing update first.");
  return { action: "resubmit", updatedAt, consent, details: prepareListingDetails("PUBLIC", details) } as const;
}

export function PublisherControls({ id, updatedAt, enrollment, editor, children }: {
  id: string;
  updatedAt: string;
  enrollment: EnrollmentAction | null;
  editor?: Editor;
  children?: ReactNode;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(editor?.rejected ?? false);

  function manage(input: ReturnType<typeof prepareListingUpdate> | { action: EnrollmentAction; updatedAt: string }) {
    if (pending) return;
    setError(null);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/betas/${encodeURIComponent(id)}/manage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const result = await response.json();
        if (!response.ok || result?.id !== id) {
          setError(typeof result?.error === "string" ? result.error : "Could not update this beta. Refresh and try again.");
          return;
        }
        startTransition(() => {
          setEditing(false);
          router.refresh();
        });
      } catch {
        setError("Could not confirm the update. Refresh to check the current status.");
      }
    });
  }

  function toggleEditor() {
    setError(null);
    setEditing(!editing);
  }

  return <div className="space-y-3" aria-busy={pending}>
    {editing && editor ? <ListingEditor editor={editor} pending={pending} onCancel={toggleEditor}
      onSubmit={(consent, details) => {
        try {
          manage(prepareListingUpdate(updatedAt, consent, details));
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Check the listing details.");
        }
      }}>{children}</ListingEditor>
      : <div className="flex flex-wrap gap-2">
        {editor && <Button type="button" size="sm" disabled={pending} onClick={toggleEditor}>Edit public listing</Button>}
        {enrollment && <Button type="button" size="sm" variant="outline" disabled={pending}
          onClick={() => manage({ action: enrollment, updatedAt })}>
          {pending ? "Updating..." : labels[enrollment]}
        </Button>}
      </div>}
    {error && <p role="alert" className="break-words text-sm text-danger">{error}</p>}
  </div>;
}

function ListingEditor({ editor, pending, onCancel, onSubmit, children }: {
  editor: Editor;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (consent: boolean, details: ListingDetails) => void;
  children?: ReactNode;
}) {
  const [details, setDetails] = useState(editor.initialDetails);
  const [consent, setConsent] = useState(false);
  const canSubmit = consent && !!details.category && details.publisherName.trim().length >= 2 && !!details.testingFocus.trim();
  return <form onSubmit={event => {
    event.preventDefault();
    if (canSubmit) onSubmit(consent, details);
  }}>
    <fieldset className="min-w-0 space-y-4 border-t border-border pt-3" disabled={pending}>
      <legend className="pr-3 font-semibold">{editor.rejected ? "Correct this listing" : "Edit public listing"}</legend>
      {children}
      <ListingFields details={details} onChange={value => { setDetails(value); setConsent(false); }} />
      <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-muted p-3 text-sm leading-5">
        <input type="checkbox" name="consent" required className="mt-0.5 size-4 shrink-0 accent-brand" checked={consent}
          onChange={event => setConsent(event.target.checked)} />
        I agree to resubmit these details, the current app name, description and images for admin review and publication in Explore if approved.
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={pending || !canSubmit}>
          {pending ? "Submitting..." : editor.approved ? "Submit changes for review" : "Resubmit for review"}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </fieldset>
  </form>;
}
