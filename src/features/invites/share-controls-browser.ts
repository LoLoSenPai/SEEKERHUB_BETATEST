export async function copyLink(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    return "copied" as const;
  } catch {
    return "manual" as const;
  }
}

export async function shareLink(url: string) {
  try {
    await navigator.share({ title: "Android beta on SeekerHub", url });
    return "idle" as const;
  } catch (error) {
    return error instanceof Error && error.name === "AbortError" ? "idle" as const : "failed" as const;
  }
}

// Each dialog owns its canvas. Never export a dismissed invitation.
export async function renderQr(canvas: HTMLCanvasElement, url: string, signal: AbortSignal) {
  const qr = await import("qrcode");
  if (signal.aborted) return;
  await qr.toCanvas(canvas, url, { width: 1024, margin: 4 });
  if (signal.aborted) return;
  const png = canvas.toDataURL("image/png");
  if (!png.startsWith("data:image/png;base64,")) throw new Error("PNG export failed");
  return png;
}
