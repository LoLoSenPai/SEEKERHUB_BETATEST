"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Check, Copy, Download, QrCode, Share2, X } from "lucide-react";
import { Button, buttonVariants } from "@/src/components/ui/button";
import { copyLink, renderQr, shareLink } from "./share-controls-browser";

const subscribe = () => () => {};
const guidance = {
  invite: "Private invite. Send the link or QR code only to your intended testers.",
  direct: "Direct release. Only eligible signed-in testers can access this build.",
  public: "Public beta. Anyone can view the page. Eligibility and place limits apply.",
  unlisted: "Unlisted beta. Anyone with the link or QR code can view and forward it.",
};
type Audience = keyof typeof guidance;
type Props = { url: string; direct?: boolean; beta?: "public" | "unlisted" };

export function ShareControls({ url, direct, beta }: Props) {
  const audience = beta ?? (direct ? "direct" : "invite");
  return <LinkActions key={audience + url} url={url} audience={audience} />;
}

function LinkActions({ url, audience }: { url: string; audience: Audience }) {
  const canShare = useSyncExternalStore(subscribe, () => typeof navigator.share === "function", () => false);
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const manual = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<"idle" | "copying" | "copied" | "manual" | "sharing" | "failed">("idle");
  const kind = audience === "invite" ? "Invite" : audience === "direct" ? "Release" : "Beta";
  const busy = status === "copying" || status === "sharing";

  useEffect(() => {
    if (status === "manual" && !dialog.current?.open) manual.current?.focus();
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy() {
    setStatus("copying");
    setStatus(await copyLink(url));
  }

  async function share() {
    setStatus("sharing");
    setStatus(await shareLink(url));
  }

  return <div className="min-w-0 space-y-2">
    <p className="text-xs leading-5 text-muted-foreground">{guidance[audience]} Scan the QR code with your Android phone.</p>
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" variant="outline" aria-disabled={busy} onClick={busy ? undefined : copy}
        aria-label={status === "copied" ? `${kind} link copied` : `Copy ${kind.toLowerCase()} link`}>
        {status === "copied" ? <Check className="size-4" /> : <Copy className="size-4" />}
        <span role="status">{status === "copying" ? "Copying..." : status === "copied" ? "Copied" : "Copy link"}</span>
      </Button>
      <Button type="button" size="sm" variant="outline" aria-haspopup="dialog" onClick={() => {
        dialog.current?.showModal();
        setOpen(true);
      }}><QrCode className="size-4" />QR code</Button>
      {canShare && <Button type="button" size="sm" variant="outline" aria-disabled={busy} onClick={busy ? undefined : share}>
        <Share2 className="size-4" />Share
      </Button>}
    </div>
    {status === "failed" && <p role="status" className="text-sm">Sharing unavailable. Copy the link instead.</p>}
    {status === "manual" && <label className="block text-sm">
      Copy manually with Ctrl+C, Cmd+C or touch and hold.
      <input ref={manual} readOnly value={url} autoComplete="off" spellCheck={false}
        onFocus={event => event.currentTarget.select()} onClick={event => event.currentTarget.select()}
        className="mt-1 block w-full rounded-xl border border-border bg-card p-2 text-base" />
    </label>}
    <dialog ref={dialog} aria-labelledby={titleId} onClose={() => {
      if (!dialog.current?.open) setOpen(false);
    }} className="m-auto w-[min(90%,24rem)] rounded-3xl border border-border bg-card p-5 text-foreground shadow-2xl backdrop:bg-black/60">
      <div className="flex items-center justify-between gap-3">
        <h3 id={titleId} className="font-bold">Scan to open on Android</h3>
        <Button type="button" size="sm" variant="ghost" aria-label="Close QR code" onClick={() => dialog.current?.close()}><X className="size-5" /></Button>
      </div>
      {open && <QrPanel url={url} audience={audience} />}
    </dialog>
  </div>;
}

function QrPanel({ url, audience }: { url: string; audience: Audience }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [png, setPng] = useState<string | null>(null);

  useEffect(() => {
    if (!canvas.current) return;
    const controller = new AbortController();
    void renderQr(canvas.current, url, controller.signal).then(result => {
      if (result && !controller.signal.aborted) setPng(result);
    }).catch(() => {
      if (!controller.signal.aborted) setPng("");
    });
    return () => controller.abort();
  }, [url]);

  return <div className="mt-3 space-y-3">
    <p className="text-sm leading-6 text-muted-foreground">{guidance[audience]}</p>
    {/* Override qrcode's inline PNG dimensions only for the on-screen preview. */}
    <canvas ref={canvas} role="img" aria-label={`QR code for ${audience} access`} hidden={!png}
      className="mx-auto aspect-square h-auto! w-full! max-w-[clamp(9rem,100dvh-16rem,20rem)] rounded-xl" />
    {png ? <a download={`seekerhub-${audience}-qr.png`} href={png} className={buttonVariants({ className: "w-full" })}>
      <Download className="size-4" />Download QR code (PNG)
    </a> : <p role="status">{png === null ? "Creating QR code..." : "Could not create a QR code. Close this window and copy the link instead."}</p>}
  </div>;
}
