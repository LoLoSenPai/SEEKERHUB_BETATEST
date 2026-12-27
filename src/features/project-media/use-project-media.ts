"use client";

import { startTransition, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { MAX_SCREENSHOTS, type ProjectMediaItem, type ProjectMediaKind } from "./types";

const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;
const names = { ICON: "App icon", BANNER: "App banner", SCREENSHOT: "Screenshot" };
export type EditorMedia = ProjectMediaItem & { localUrl?: string; saving?: boolean };
type Upload = { files: File[]; kind: ProjectMediaKind; replaceId?: string };

export function mediaSelectionError({ files, kind, replaceId }: Upload, media: EditorMedia[]) {
  if (kind === "SCREENSHOT" && !replaceId) {
    const remaining = MAX_SCREENSHOTS - media.filter(item => item.kind === kind).length;
    if (files.length > remaining) return `Not enough space for this selection. Screenshot slots left: ${remaining}.`;
  } else if (files.length !== 1) {
    return "Choose one image at a time for this slot.";
  }
  if (files.some(file => !["image/jpeg", "image/png", "image/webp"].includes(file.type) || !file.size || file.size > 3 * 1024 * 1024)) {
    return "Choose a static JPEG, PNG or WebP image, up to 3 MiB.";
  }
  return "";
}

export function useProjectMedia(projectId: string, initialMedia: ProjectMediaItem[]) {
  const router = useRouter();
  const hydrated = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
  const [media, setMedia] = useState<EditorMedia[]>(initialMedia);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<Upload | null>(null);
  const inFlight = useRef(false);
  const alive = useRef(true);
  const objectUrls = useRef(new Set<string>());

  useEffect(() => {
    alive.current = true;
    const urls = objectUrls.current;
    return () => { alive.current = false; for (const url of urls) URL.revokeObjectURL(url); urls.clear(); };
  }, []);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  function updateMedia(next: EditorMedia[]) {
    if (!alive.current) return;
    const retained = new Set(next.map(item => item.localUrl).filter(Boolean));
    for (const url of objectUrls.current) {
      if (!retained.has(url)) { URL.revokeObjectURL(url); objectUrls.current.delete(url); }
    }
    setMedia(next);
  }

  async function mutate(query: URLSearchParams, options?: RequestInit, optimistic?: EditorMedia[], upload?: Upload) {
    if (!hydrated || inFlight.current) return;
    let previous = media;
    let saved = 0;
    const count = upload?.files.length ?? 1;
    inFlight.current = true;
    setBusy(true); setError(""); setRetry(null); setStatus(options?.method ? "Saving changes..." : "Refreshing images...");
    if (optimistic) setMedia(optimistic);
    let safeToRetry = false;
    try {
      // Hold the lock for the batch. Each response is the rollback point for the next file.
      while (saved < count) {
        let localUrl: string | undefined;
        if (upload) {
          const file = upload.files[saved];
          localUrl = preview(file, upload, previous);
          options = { method: "POST", headers: { "Content-Type": file.type }, body: file };
          if (count > 1) setStatus(`Saving screenshot ${saved + 1} of ${count}...`);
        }
        const response = await fetch(`/api/project-media?${query}`, { ...options, credentials: "same-origin", cache: "no-store" });
        // A rejected input is retryable. A lost response/5xx can follow a committed write.
        safeToRetry = response.status >= 400 && response.status < 500;
        const result = await response.json() as { media?: ProjectMediaItem[]; error?: string };
        if (!response.ok || !result.media) throw new Error(result.error ?? "Unable to save images.");
        if (!alive.current) return;
        const next: EditorMedia[] = result.media.map(item => ({ ...item, localUrl: previous.find(old => old.id === item.id)?.localUrl }));
        if (upload && localUrl) {
          const added = next.find(item => item.kind === upload.kind && !previous.some(old => old.id === item.id));
          if (added) added.localUrl = localUrl;
        }
        updateMedia(next);
        previous = next;
        saved++;
      }
      const message = upload ? count > 1 ? `${count} screenshots saved.` : `${names[upload.kind]} saved.`
        : options?.method === "DELETE" ? "Image removed." : options?.method === "PATCH" ? "Screenshot order saved." : "Images refreshed.";
      setStatus(message);
    } catch (caught) {
      if (!alive.current) return;
      updateMedia(previous);
      setStatus("");
      const detail = caught instanceof Error ? caught.message : "Unable to save images.";
      const progress = count > 1 ? `Stopped at screenshot ${saved + 1} of ${count}. ${saved} saved. ` : "";
      setError(progress + (safeToRetry ? `${detail} Your previous images are unchanged.` : `${detail} We could not confirm the save. Refresh images to check before uploading again.`));
      if (safeToRetry && upload) setRetry({ ...upload, files: upload.files.slice(saved) });
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
      if (alive.current && saved && options?.method) startTransition(() => router.refresh());
    }
  }

  function upload(files: File[], kind: ProjectMediaKind, replaceId?: string) {
    if (!hydrated || inFlight.current || !files.length) return;
    const batch = { files, kind, replaceId };
    const invalid = mediaSelectionError(batch, media);
    if (invalid) {
      setStatus(""); setRetry(null); setError(invalid); return;
    }
    void mutate(new URLSearchParams({ projectId, kind, ...(replaceId ? { replaceId } : {}) }), { method: "POST" }, undefined, batch);
  }

  function preview(file: File, { kind, replaceId }: Upload, previous: EditorMedia[]) {
    const localUrl = URL.createObjectURL(file);
    objectUrls.current.add(localUrl);
    const original = previous.find(item => replaceId ? item.id === replaceId : item.kind === kind && kind !== "SCREENSHOT");
    const pending: EditorMedia = { id: original?.id ?? `local-${crypto.randomUUID()}`, kind, position: original?.position ?? previous.filter(item => item.kind === kind).length,
      width: kind === "BANNER" ? 1200 : kind === "ICON" ? 512 : 1080, height: kind === "BANNER" ? 600 : kind === "ICON" ? 512 : 1920,
      url: localUrl, localUrl, saving: true };
    setMedia(original ? previous.map(item => item.id === original.id ? pending : item) : [...previous, pending]);
    if (kind === "SCREENSHOT") {
      const image = new Image();
      image.onload = () => {
        if (alive.current) setMedia(current => current.map(item => item.localUrl === localUrl && item.saving
          ? { ...item, width: image.naturalWidth, height: image.naturalHeight } : item));
      };
      image.src = localUrl;
    }
    return localUrl;
  }

  function remove(id: string) {
    void mutate(new URLSearchParams({ projectId, id }), { method: "DELETE" }, media.filter(item => item.id !== id));
  }
  function reorder(ids: string[]) {
    if (ids.length !== media.filter(item => item.kind === "SCREENSHOT").length || new Set(ids).size !== ids.length) return;
    void mutate(new URLSearchParams({ projectId }), { method: "PATCH", body: JSON.stringify({ projectId, ids }), headers: { "Content-Type": "application/json" } },
      media.map(item => item.kind === "SCREENSHOT" ? { ...item, position: ids.indexOf(item.id) } : item));
  }

  return { media, busy, hydrated, status, error, upload, remove, reorder,
    retry: retry ? () => upload(retry.files, retry.kind, retry.replaceId) : undefined,
    refresh: () => void mutate(new URLSearchParams({ projectId })) };
}
