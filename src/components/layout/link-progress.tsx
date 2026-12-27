"use client";

import { useLinkStatus } from "next/link";
import { LoaderCircle } from "lucide-react";

/** Render inside a Link; Next clears the hint on completion or interrupted navigation. */
export function LinkProgress({ label }: { label: string }) {
  const { pending } = useLinkStatus();
  return pending ? (
    <span role="status" className="link-progress inline-flex shrink-0 items-center">
      <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />
      <span className="sr-only">Opening {label}</span>
    </span>
  ) : null;
}
