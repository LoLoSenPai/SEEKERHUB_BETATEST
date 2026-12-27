"use client";

import { useState, useTransition } from "react";
import { setFeedbackEmailsAction } from "./actions";

export function FeedbackEmailDescription() {
  return (
    <span className="mt-1 block text-xs leading-5 text-muted-foreground">
      Get a summary of new reports, replies and retests across all your apps at most once an hour.
      Emails about public listing moderation decisions are sent separately, even when summaries are off.
    </span>
  );
}

export function FeedbackEmailToggle({ enabled }: { enabled: boolean }) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState("");

  function toggle() {
    startTransition(async () => {
      const saved = await setFeedbackEmailsAction(!enabled).catch(() => false);
      setMessage(saved ? "Saved" : "Could not save. Try again.");
    });
  }

  return (
    <div className="my-4 flex items-start justify-between gap-3 text-sm">
      <div>
        <span id="feedback-email-label" className="font-semibold">Tester feedback emails</span>
        <FeedbackEmailDescription />
      </div>
      <div className="shrink-0 text-right">
        <button type="button" role="switch" aria-labelledby="feedback-email-label" aria-checked={enabled}
          disabled={pending} onClick={toggle}
          className="min-w-16 rounded-full border px-3 py-1.5 font-semibold aria-checked:border-brand aria-checked:text-brand disabled:opacity-60">
          {enabled ? "On" : "Off"}
        </button>
        <span role="status" className="block max-w-24 text-xs">{pending ? "Saving..." : message}</span>
      </div>
    </div>
  );
}
