"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import type { FeedbackType } from "@prisma/client";
import { toast } from "sonner";
import { Button } from "@/src/components/ui/button";
import { FileDropZone } from "@/src/components/ui/file-drop-zone";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { Select } from "@/src/components/ui/select";
import { Textarea } from "@/src/components/ui/textarea";
import { isIssue, sentimentLabels, severityLabels, typeLabels } from "./feedback";

const prompts = {
  GENERAL: "What stood out to you?",
  BUG: "What happened? What did you expect instead?",
  INSTALLATION: "Where did installation stop? Was there an error message?",
  IDEA: "What would make this app better for you?",
};

export type FeedbackFormProps = {
  releaseId: string;
  versions: { id: string; versionName: string; versionCode: number }[];
  lastRequestId?: string;
  canEmail: boolean;
};

export function FeedbackForm({ releaseId, versions, lastRequestId, canEmail }: FeedbackFormProps) {
  const id = useId();
  const [type, setType] = useState<FeedbackType>("GENERAL");
  const [loading, setLoading] = useState(false);
  const submitting = useRef(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [image, setImage] = useState<{ file: File; url: string } | null>(null);
  const [fileError, setFileError] = useState("");
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url); }, [image]);

  function attachScreenshot(files: FileList | null) {
    if (!files?.length || image || submitting.current) return;
    if (files.length !== 1) {
      setFileError("Attach one screenshot at a time.");
      return;
    }
    const file = files[0];
    if (!file.size || file.size > 3 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setFileError("Choose a JPEG, PNG or WebP up to 3 MiB. No image attached.");
      return;
    }
    setImage({ file, url: URL.createObjectURL(file) });
    setFileError("");
  }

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
          const payloadJson = JSON.stringify({
            releaseId: formData.get("testedBuild") || releaseId,
            type,
            sentiment: formData.get("sentiment") || null,
            title: formData.get("title"),
            description,
            severity: formData.get("severity"),
            shareDevice: formData.has("shareDevice"),
            notifyByEmail: formData.has("notifyByEmail"),
          });
          const upload = new FormData();
          if (image) {
            upload.set("payload", payloadJson);
            upload.set("screenshot", image.file, "screenshot");
          }
          const response = await fetch("/api/feedback", {
            method: "POST",
            headers: image ? undefined : { "content-type": "application/json" },
            body: image ? upload : payloadJson,
          });
          const payload = await response.json();

          if (!response.ok) {
            throw new Error(payload.error ?? "Unable to submit feedback.");
          }

          toast.success("Feedback sent.");
          setMessage({ type: "success", text: "Feedback sent to the builder. Thank you." });
          form.reset();
          setType("GENERAL");
          setImage(null);
          setFileError("");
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
      {versions.length > 1 ? <div className="grid min-w-0 gap-2">
        <Label htmlFor={id + "-build"}>Which build did you test?</Label>
        <Select id={id + "-build"} name="testedBuild" required disabled={loading}
          defaultValue={lastRequestId === releaseId ? releaseId : ""}>
          <option value="" disabled>Choose your version</option>
          {versions.map(v => <option key={v.id} value={v.id}>
            {v.versionName} (#{v.versionCode}){v.id === lastRequestId ? " - last requested" : v.id === releaseId ? " - this page" : ""}
          </option>)}
        </Select>
      </div> : <p className="text-sm text-muted-foreground">For version {versions[0].versionName} (#{versions[0].versionCode})</p>}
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
        <FileDropZone className="grid gap-1 rounded-xl" disabled={loading || Boolean(image)} onFiles={attachScreenshot}>
          {image ? <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- Local blob, never sent to the image optimizer. */}
            <img className="h-24 w-20 rounded-lg bg-muted object-contain" src={image.url} alt="Screenshot preview" />
            <Button type="button" variant="ghost" onClick={() => setImage(null)}><X size={16} /> Remove screenshot</Button>
          </div> : <label className="relative flex min-h-11 w-fit cursor-pointer items-center gap-2 rounded-xl border border-border px-3 text-sm font-semibold focus-within:ring-2 focus-within:ring-ring">
            <ImagePlus size={16} aria-hidden="true" />Attach screenshot
            <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={event => {
              attachScreenshot(event.currentTarget.files);
              event.currentTarget.value = "";
            }} />
          </label>}
          {fileError && <p role="alert" className="text-sm text-danger">{fileError}</p>}
          <p className="text-xs leading-5 text-muted-foreground">{!image && "Or drop one screenshot here. "}Up to 3 MiB. Visible to you and the publisher for 30 days. Hide private details first.</p>
        </FileDropZone>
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
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" name="shareDevice" defaultChecked />Include browser and operating system names</label>
        {canEmail && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" name="notifyByEmail" />Email me about replies and retest requests</label>}
      </fieldset>
      <div aria-live="polite">{message ? <p role={message.type === "error" ? "alert" : "status"} className={message.type === "error" ? "text-sm text-danger" : "text-sm text-foreground"}>{message.text}</p> : null}</div>
      {message?.type === "success" ? <Link href="/tester/feedback" className="text-sm font-semibold underline">View your feedback</Link> : null}
      <Button type="submit" disabled={loading}>
        {loading ? "Submitting..." : "Submit feedback"}
      </Button>
    </form>
  );
}
