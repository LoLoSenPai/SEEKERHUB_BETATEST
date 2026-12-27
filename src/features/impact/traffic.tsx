"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { batchLimit, intents, publicView, trafficSource, type Surface, type TrafficEvent } from "./dimensions";

function optedOut() {
  return navigator.doNotTrack === "1" ||
    (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

function createQueue() {
  const events: TrafficEvent[] = [];
  let timer: number | undefined;

  function flush() {
    window.clearTimeout(timer);
    timer = undefined;
    const batch = events.splice(0);
    if (!batch.length || optedOut()) return;
    void fetch("/api/traffic", {
      method: "POST",
      mode: "same-origin",
      credentials: "omit",
      referrer: "",
      referrerPolicy: "no-referrer",
      redirect: "error",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(batch),
    }).catch(() => undefined);
  }

  function record(surface: Surface) {
    if (optedOut() || events.length >= batchLimit) return;
    events.push([surface, trafficSource(window.location.search)]);
    timer ??= window.setTimeout(flush, 5000);
  }
  return { record, flush };
}

export function Traffic() {
  const path = usePathname();
  const queue = useRef<ReturnType<typeof createQueue> | null>(null);
  const lastPath = useRef<string | null>(null);

  useEffect(() => {
    if (optedOut()) return;
    const pending = queue.current ??= createQueue();
    const view = publicView(path);
    if (!view) lastPath.current = null;

    function onVisibility() {
      if (document.visibilityState !== "visible") {
        pending.flush();
      } else if (view && path === window.location.pathname && lastPath.current !== path) {
        lastPath.current = path;
        pending.record(view);
      }
    }

    function onClick(event: MouseEvent) {
      if (!event.isTrusted || !view || path !== window.location.pathname || !(event.target instanceof Element)) return;
      const value = event.target.closest("[data-traffic]")?.getAttribute("data-traffic");
      const intent = intents.find(item => item === value);
      if (intent) pending.record(`click-${intent}`);
    }

    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", pending.flush);
    if (view) document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", pending.flush);
      document.removeEventListener("click", onClick, true);
    };
  }, [path]);

  return null;
}
