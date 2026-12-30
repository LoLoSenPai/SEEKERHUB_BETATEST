"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

export function RefreshLive({ id, retryPath }: { id: string; retryPath: string }) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/live/" + encodeURIComponent(id), {
      method: "POST", headers: { "x-live-action": "refresh" }, cache: "no-store",
      mode: "same-origin", redirect: "error", signal: controller.signal,
    }).then(response => {
      if (controller.signal.aborted) return;
      if (response.ok || response.status === 404) router.refresh();
      else setFailed(true);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [router, id]);

  return <section className="mx-auto max-w-3xl space-y-4 p-6">
    {failed ? <>
      <h1 className="text-2xl font-bold">We couldn’t verify the Store listing.</h1>
      <p>Feedback is temporarily unavailable. Please try again in a moment.</p>
      <a href={retryPath} className="font-semibold text-brand underline">Try again</a>
    </> : <p role="status" className="flex items-center gap-2 text-sm">
      <Loader2 className="size-5 animate-spin text-brand" />Checking for a newer Store version…
    </p>}
  </section>;
}
