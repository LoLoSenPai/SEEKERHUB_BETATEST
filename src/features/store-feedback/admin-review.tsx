"use client";

import { createContext, use, useActionState, type ReactNode } from "react";
import { Button } from "@/src/components/ui/button";
import { reviewStoreImport } from "./admin-actions";

const ReviewContext = createContext<{ submit: (form: FormData) => void; pending: boolean } | null>(null);

// Keep the result visible after the reviewed article leaves the queue.
export function ReviewQueue({ children }: { children: ReactNode }) {
  const [state, submit, pending] = useActionState(reviewStoreImport, { error: false, message: "" });
  return <ReviewContext value={{ submit, pending }}>
    <section aria-label="Pending Store imports" className="space-y-5">
      {pending ? <p role="status">Checking your decision...</p> : state.message && (
        <p role={state.error ? "alert" : "status"} className={state.error ? "text-danger" : "text-brand"}>{state.message}</p>
      )}
      {children}
    </section>
  </ReviewContext>;
}

function Check({ name, children }: { name: string; children: ReactNode }) {
  return <label className="flex cursor-pointer items-start gap-3 py-2 text-sm">
    <input required type="checkbox" name={name} value="yes" className="mt-0.5 size-4 shrink-0 accent-brand" />
    {children}
  </label>;
}

export function ReviewActions({ projectId, revision, canApprove }: {
  projectId: string; revision: string; canApprove: boolean;
}) {
  const review = use(ReviewContext);
  if (!review) throw new Error("Missing review queue.");
  const fields = <>
    <input type="hidden" name="projectId" value={projectId} />
    <input type="hidden" name="revision" value={revision} />
  </>;

  return <div className="mt-5 grid gap-5 border-t border-border pt-5 sm:grid-cols-[2fr_1fr]">
    {canApprove ? <form action={review.submit}>
      {fields}
      <input type="hidden" name="decision" value="approve" />
      <fieldset disabled={review.pending}>
        <legend className="font-bold">Confirm publisher link</legend>
        <Check name="mintVerified">I independently matched this App Collection to the published Android package.</Check>
        <Button type="submit" className="mt-2">Approve for feedback only</Button>
      </fieldset>
    </form> : <p className="text-sm text-danger">Version evidence is incomplete. Approval is unavailable.</p>}
    <form action={review.submit}>
      {fields}
      <input type="hidden" name="decision" value="decline" />
      <fieldset disabled={review.pending}>
        <legend className="font-bold">Decline request</legend>
        <Check name="confirmDecline">I confirm this import should be declined.</Check>
        <Button type="submit" variant="outline" className="mt-2">Decline import</Button>
      </fieldset>
    </form>
  </div>;
}
