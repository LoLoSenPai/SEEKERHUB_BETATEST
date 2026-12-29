"use client";

import Link, { useLinkStatus } from "next/link";
import { useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";

function NavigationProgress() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return createPortal(
    <span role="status" className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-0.5 bg-brand motion-safe:animate-pulse">
      <span className="sr-only">Opening page</span>
    </span>, document.body);
}

// Warm the route shell on intent, never force a full prefetch of live access
// checks, signed URLs or every listing in the grid.
export function IntentLink({ children, ...props }: Omit<ComponentProps<typeof Link>, "prefetch" | "onMouseEnter" | "onFocus">) {
  const [warm, setWarm] = useState(false);
  return <Link {...props} prefetch={warm ? null : false}
    onMouseEnter={() => setWarm(true)} onFocus={() => setWarm(true)}>
    {children}
    <NavigationProgress />
  </Link>;
}
