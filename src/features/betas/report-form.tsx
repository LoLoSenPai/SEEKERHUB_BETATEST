"use client";

import { useState } from "react";
import { Button } from "@/src/components/ui/button";
import { reportReasons } from "./report";

export function ReportBeta({ id }: { id: string }) {
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  return <details className="mt-2">
    <summary className="cursor-pointer py-2 font-semibold text-brand underline underline-offset-4">Report this beta</summary>
    {submitted ? <p role="status">Thanks. Your report was sent to SeekerHub for review.</p> :
      <form className="mt-2 grid min-w-0 max-w-lg grid-cols-1 gap-3" onSubmit={async event => {
        event.preventDefault();
        if (pending) return;
        const data = new FormData(event.currentTarget);
        setPending(true);
        setError("");
        try {
          const response = await fetch("/api/betas/" + id + "/report", {
            method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(Object.fromEntries(data)),
          });
          if (response.ok) setSubmitted(true);
          else setError((await response.json()).error || "Unable to send your report.");
        } catch { setError("Connection interrupted. Please try again."); }
        finally { setPending(false); }
      }}>
        <p>Reports go to the moderators, not the publisher. Do not include passwords or wallet keys.</p>
        <label className="grid gap-1 font-semibold">Reason
          <select name="reason" className="w-full min-w-0 rounded-xl border border-input bg-card p-3 text-base text-foreground" required>
            {Object.entries(reportReasons).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          </select>
        </label>
        <label className="grid gap-1 font-semibold">What happened?
          <textarea name="details" required minLength={10} maxLength={1500} rows={4} className="rounded-xl border border-input bg-card p-3 text-base text-foreground" />
        </label>
        {error && <p role="alert" className="text-danger">{error}</p>}
        <Button type="submit" disabled={pending}>{pending ? "Sending…" : "Send report"}</Button>
      </form>}
  </details>;
}
