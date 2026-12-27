"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, LoaderCircle } from "lucide-react";

export function BuildPicker({ selected, options }: {
  selected: string;
  options: { href: string; label: string; version: string }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const active = options.find(option => option.href === selected);
  return <label className="relative inline-flex min-h-11 max-w-full items-center gap-3 rounded-lg focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background">
    <span aria-hidden="true" className="min-w-0 text-2xl leading-tight font-extrabold tracking-tight tabular-nums [font-family:var(--font-display),sans-serif] [overflow-wrap:anywhere]">
      {active ? `Build ${active.version}` : "Choose a build"}
    </span>
    <select value={selected} aria-label="Version" disabled={pending}
      className="absolute inset-0 z-10 size-full cursor-pointer bg-card text-base opacity-0"
      onChange={event => {
        const href = event.target.value;
        if (href && href !== selected) startTransition(() => router.push(href));
      }}>
      {!selected && <option value="" disabled>Choose a build</option>}
      {options.map(option => <option key={option.href} value={option.href}>{option.label}</option>)}
    </select>
    <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-surface">
      {pending ? <span role="status">
        <LoaderCircle aria-hidden="true" size={18} className="text-brand motion-safe:animate-spin" />
        <span className="sr-only">Opening build</span>
      </span> : <ChevronDown aria-hidden="true" className="size-5" />}
    </span>
  </label>;
}
