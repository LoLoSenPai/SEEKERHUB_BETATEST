"use client";

import { useId, useRef, useState, useSyncExternalStore } from "react";
import { QrCode, Share2, X } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import { InviteLinkCopyButton } from "./invite-link-copy-button";

const subscribe = () => () => {};

export function ShareControls({ url, direct = false, beta = false }: { url: string; direct?: boolean; beta?: boolean }) {
  const canShare = useSyncExternalStore(subscribe, () => typeof navigator.share === "function", () => false);
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [qrStatus, setQrStatus] = useState<"loading" | "ready" | "error">("loading");
  const [shareError, setShareError] = useState(false);

  async function showCode() {
    dialog.current?.showModal();
    setQrStatus("loading");
    try {
      // Keep the bearer URL on this device. Never send it to a QR service.
      const qr = await import("qrcode");
      if (!canvas.current) return;
      await qr.toCanvas(canvas.current, url, { width: 360, margin: 4 });
      setQrStatus("ready");
    } catch {
      setQrStatus("error");
    }
  }

  async function share() {
    setShareError(false);
    try {
      await navigator.share({ title: "Android beta on SeekerHub", url });
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) setShareError(true);
    }
  }

  return <div className="flex min-w-0 flex-wrap items-center gap-2">
    <InviteLinkCopyButton url={url} label={beta ? "Copy beta link" : direct ? "Copy release link" : "Copy invite link"}
      copiedLabel={beta ? "Beta link copied" : direct ? "Release link copied" : "Invite link copied"} />
    <Button size="sm" variant="outline" aria-haspopup="dialog" onClick={showCode}><QrCode className="size-4" />QR code</Button>
    {canShare ? <Button size="sm" variant="outline" onClick={share}><Share2 className="size-4" />Share</Button> : null}
    {shareError ? <p role="status" className="text-sm">Sharing unavailable. Copy the link instead.</p> : null}
    <dialog ref={dialog} aria-labelledby={titleId} className="m-auto w-[min(90%,24rem)] rounded-3xl border border-border bg-card p-5 text-foreground shadow-2xl backdrop:bg-black/60">
      <div className="flex items-center justify-between gap-3">
        <h3 id={titleId} className="font-bold">Scan to open on Android</h3>
        <Button size="sm" variant="ghost" aria-label="Close QR code" onClick={() => dialog.current?.close()}><X className="size-5" /></Button>
      </div>
      <canvas ref={canvas} role="img" aria-label={beta ? "QR code for the beta link" : "QR code for the private beta link"} hidden={qrStatus !== "ready"} className="my-4 aspect-square w-full rounded-xl" />
      {qrStatus !== "ready" ? <p role="status" className="my-4">{qrStatus === "loading" ? "Creating QR code..." : "Could not create a QR code. Copy the link instead."}</p> : null}
      <p className="text-sm leading-6 text-muted-foreground">{beta ? "Anyone with this code can open the beta page. Eligibility and place limits apply." : "Only share this code with your intended testers. The same access rules apply."}</p>
      <p className="mt-3 select-all break-all font-mono text-xs">{url}</p>
    </dialog>
  </div>;
}
