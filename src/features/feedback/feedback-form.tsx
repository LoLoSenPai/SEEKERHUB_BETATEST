"use client";

import Link from "next/link";
import { useId, useRef, useState } from "react";
import type { FeedbackType } from "@prisma/client";
import { toast } from "sonner";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { Select } from "@/src/components/ui/select";
import { Textarea } from "@/src/components/ui/textarea";
import { useDeviceContext } from "@/src/features/seeker/use-device-context";
import { isIssue, sentimentLabels, severityLabels, typeLabels } from "./feedback";

const prompts = {
  GENERAL: "What stood out to you?",
  BUG: "What happened? What did you expect instead?",
  INSTALLATION: "Where did installation stop? Was there an error message?",
  IDEA: "What would make this app better for you?",
};

export function FeedbackForm({ releaseId }: { releaseId: string }) {
  const id = useId();
  const [type, setType] = useState<FeedbackType>("GENERAL");
  const [loading, setLoading] = useState(false);
  const submitting = useRef(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const { context, deviceProfileId, persistDeviceProfile } = useDeviceContext();

  return (
    <form
      className="grid gap-4"
      onSubmit={async (event) => {
        event.preventDefault();
        if (submitting.current) return;
        submitting.current = true;
        const form = event.currentTarget;
        setLoading(true);
        setMessage(null);

        try {
          const formData = new FormData(form);
          const description = String(formData.get("description") ?? "").trim();
          if (!description) throw new Error("Write a short description before submitting.");
          const persistedDeviceProfileId = await persistDeviceProfile();
          const response = await fetch("/api/feedback", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              releaseId,
              type,
              sentiment: formData.get("sentiment") || null,
              title: formData.get("title"),
              description,
              severity: formData.get("severity"),
              deviceProfileId: persistedDeviceProfileId ?? deviceProfileId,
              deviceContext: context,
            }),
          });
          const payload = await response.json();

          if (!response.ok) {
            throw new Error(payload.error ?? "Unable to submit feedback.");
          }

          toast.success("Feedback sent.");
          setMessage({ type: "success", text: "Feedback sent to the builder. Thank you." });
          form.reset();
          setType("GENERAL");
        } catch (error) {
          const text = error instanceof Error ? error.message : "Feedback submission failed.";
          setMessage({ type: "error", text });
          toast.error(text);
        } finally {
          submitting.current = false;
          setLoading(false);
        }
      }}
    >
      <fieldset disabled={loading} className="grid min-w-0 gap-4">
        <legend className="mb-2 text-sm font-medium">Feedback type</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(Object.keys(typeLabels) as FeedbackType[]).map((value) => (
            <label key={value} className="relative">
              <input type="radio" name="type" value={value} checked={type === value}
                onChange={() => setType(value)} className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0" />
              <span className="flex min-h-11 items-center justify-center rounded-xl border border-border bg-card px-1 text-sm font-medium peer-checked:border-brand peer-checked:bg-brand-soft peer-checked:font-bold peer-checked:text-brand peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
                {typeLabels[value]}
              </span>
            </label>
          ))}
        </div>
        <div className="grid gap-2">
          <Label htmlFor={id + "-description"}>Description</Label>
          <Textarea id={id + "-description"} name="description" placeholder={prompts[type]} maxLength={5000} required />
        </div>
        {isIssue(type) ? (
          <div className="grid min-w-0 gap-3">
            <div className="grid gap-2">
              <Label htmlFor={id + "-title"}>Title</Label>
              <Input id={id + "-title"} name="title" maxLength={120} placeholder="Optional short summary" />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor={id + "-severity"}>Severity</Label>
              <Select id={id + "-severity"} className="min-w-0" name="severity" defaultValue="NONE">
                {Object.entries(severityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select>
            </div>
          </div>
        ) : null}
        <div className="grid gap-2">
          <Label htmlFor={id + "-sentiment"}>How did it feel? (optional)</Label>
          <Select id={id + "-sentiment"} name="sentiment" defaultValue="">
            <option value="">No preference</option>
            {Object.entries(sentimentLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </div>
      </fieldset>
      <p className="text-xs leading-5 text-muted-foreground">Browser and device details may be included. Don’t share passwords or other sensitive information.</p>
      <div aria-live="polite">{message ? <p role={message.type === "error" ? "alert" : "status"} className={message.type === "error" ? "text-sm text-danger" : "text-sm text-foreground"}>{message.text}</p> : null}</div>
      {message?.type === "success" ? <Link href="/tester/feedback" className="text-sm font-semibold underline">View your feedback</Link> : null}
      <Button type="submit" disabled={loading}>
        {loading ? "Submitting..." : "Submit feedback"}
      </Button>
    </form>
  );
}
