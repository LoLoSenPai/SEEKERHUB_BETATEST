import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Copy, Gamepad2 } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import { Select } from "@/src/components/ui/select";
import { copyLink } from "@/src/features/invites/share-controls-browser";
import { feedbackTypes, gameSnippet, platforms, type GameFeedbackType, type Platform } from "./game-links";

const instructions: Record<Platform, string> = {
  unity: "Paste into a MonoBehaviour on a GameObject. In the button’s On Click () list, add that object and select OpenFeedback().",
  android: "Paste into your Activity. Call openFeedback() in the Feedback button’s click listener.",
  web: "Paste into your script. In the button’s click handler, call openFeedback(version) or openFeedback() without a version.",
};

export function CopyText({ value, snippet = false, label = snippet ? "Copy snippet" : "Copy feedback link" }: {
  value: string; snippet?: boolean; label?: string;
}) {
  const [status, setStatus] = useState<"idle" | "copying" | "copied" | "manual">("idle");
  const manual = useRef<HTMLTextAreaElement>(null);
  const copied = snippet ? "Snippet copied" : "Link copied";

  useEffect(() => {
    if (status === "manual") manual.current?.focus();
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);

  return <>
    <Button type="button" size="sm" disabled={status === "copying"} onClick={async () => {
      setStatus("copying");
      setStatus(await copyLink(value));
    }}>
      {status === "copied" ? <Check size={15} /> : <Copy size={15} />}
      {status === "copied" ? copied : status === "copying" ? "Copying..." : label}
    </Button>
    <span role="status" className="sr-only">{status === "copied" ? copied : ""}</span>
    {status === "manual" && <label className="grid min-w-0 basis-full gap-2 text-sm">
      Copy manually with Ctrl+C, Cmd+C or touch and hold.
      <textarea ref={manual} readOnly spellCheck={false} rows={snippet ? 5 : 2} value={value}
        onFocus={event => event.currentTarget.select()} onClick={event => event.currentTarget.select()}
        className="w-full min-w-0 rounded-xl border border-input bg-card p-3 font-mono text-sm focus-visible:outline-brand" />
    </label>}
  </>;
}

export function GameLinksPanel({ url }: { url: string }) {
  const [platform, setPlatform] = useState<Platform>("unity");
  const [type, setType] = useState<GameFeedbackType>("GENERAL");
  const snippet = gameSnippet(url, platform, type);

  return <details className="group rounded-xl border border-border bg-card">
    <summary className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-3 hover:bg-muted focus-visible:outline-brand sm:px-4">
      <Gamepad2 size={21} aria-hidden className="shrink-0 text-brand" />
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <strong>Add to your game</strong>
        <span className="text-sm text-muted-foreground">Use this link for a Feedback button in Settings or the pause menu.</span>
      </span>
      <ChevronDown size={16} aria-hidden className="ml-auto shrink-0 group-open:rotate-180" />
    </summary>
    <div className="space-y-3 border-t border-border p-3 sm:p-4">
      <p className="leading-5"><strong>Link only</strong> · Paste the permanent link into the button’s Open URL action.
        The link stays the same across updates. No SDK or APK required.</p>
      <p className="text-xs leading-5 text-muted-foreground">The button opens the page but never submits feedback. Players sign in and choose what to send.</p>
      <h4 className="font-semibold">Optional code: suggest a version and feedback type</h4>
      <div className="grid gap-3 sm:max-w-lg sm:grid-cols-2">
        <label className="grid min-w-0 gap-1 font-medium">Platform
          <Select value={platform} onChange={event => setPlatform(event.target.value as Platform)} className="text-base sm:text-sm">
            {Object.entries(platforms).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
        </label>
        <label className="grid min-w-0 gap-1 font-medium">Feedback type
          <Select value={type} onChange={event => setType(event.target.value as GameFeedbackType)} className="text-base sm:text-sm">
            {Object.entries(feedbackTypes).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-[1_1_16rem] text-sm">{instructions[platform]}</p>
        <CopyText key={snippet} value={snippet} snippet />
      </div>
      <pre tabIndex={0} aria-label="Feedback button code" className="max-h-52 overflow-auto overscroll-contain select-all rounded-xl border border-border bg-background p-3 font-mono text-xs leading-5 whitespace-pre-wrap focus-visible:outline-brand [overflow-wrap:anywhere]"><code>{snippet}</code></pre>
      <p className="text-xs leading-5 text-muted-foreground">
        Type and version are editable, not verified. Use only version text (up to 80 characters).
        Never put tokens or personal data in a URL.
      </p>
    </div>
  </details>;
}
