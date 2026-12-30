"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

// One bounded catch-up per visit, never on a prefetch or on a timer.
export function InboxRefresh({ publisher = false }: { publisher?: boolean }) {
  const router = useRouter();
  const checked = useRef(false);
  useEffect(() => {
    let active = true;
    function check() {
      if (checked.current || document.visibilityState !== "visible") return;
      checked.current = true;
      void fetch("/api/live/inbox", {
        method: "POST", mode: "same-origin", redirect: "error", cache: "no-store",
        headers: { "x-live-action": publisher ? "publisher" : "tester" },
      }).then(async response => {
        if (response.ok && (await response.json()).refreshed && active) router.refresh();
      }).catch(() => { /* Opening an individual link retries its own check. */ });
    }
    document.addEventListener("visibilitychange", check);
    const frame = requestAnimationFrame(check);
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", check);
    };
  }, [publisher, router]);
  return null;
}
