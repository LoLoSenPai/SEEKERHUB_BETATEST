"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/src/components/ui/button";
import { ListingFields, type ListingDetails } from "./listing-fields";

const labels = {
  close: "Close enrollment",
  reopen: "Reopen enrollment",
  resubmit: "Resubmit for review",
};

export function PublisherControls({ id, updatedAt, action, initialDetails }: {
  id: string;
  updatedAt: string;
  action: keyof typeof labels;
  initialDetails: ListingDetails;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [details, setDetails] = useState(initialDetails);
  const resubmit = action === "resubmit";
  const canSubmit = !pending && (!resubmit || (consent && details.publisherName.trim().length >= 2 && !!details.testingFocus.trim()));

  function manage() {
    if (!canSubmit) return;
    setError(null);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/betas/${id}/manage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, updatedAt, ...(resubmit ? { consent, details } : {}) }),
        });
        const result = await response.json();
        if (!response.ok || result.id !== id) {
          setError(typeof result.error === "string" ? result.error : "Could not update this beta. Refresh and try again.");
          return;
        }
        router.refresh();
      } catch {
        setError("Could not confirm the update. Refresh to check the current status.");
      }
    });
  }

  return <div className="space-y-3">
    {resubmit && <fieldset className="min-w-0 space-y-4 border-t border-border pt-3" disabled={pending}>
      <legend className="pr-3 font-semibold">Correct this listing</legend>
      <ListingFields details={details} onChange={value => { setDetails(value); setConsent(false); }} />
      <label className="flex items-start gap-2 text-sm leading-5">
        <input type="checkbox" className="mt-1" checked={consent}
          onChange={event => setConsent(event.target.checked)} />
        I agree to resubmit these details, the current app name, description and images for admin review and publication in Explore if approved.
      </label>
    </fieldset>}
    <Button type="button" size="sm" variant="outline" onClick={manage} disabled={!canSubmit}>
      {pending ? "Updating..." : labels[action]}
    </Button>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </div>;
}
