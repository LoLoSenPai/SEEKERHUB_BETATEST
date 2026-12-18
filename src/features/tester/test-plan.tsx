"use client";

import { useState, useSyncExternalStore } from "react";
import styles from "./beta.module.css";

const subscribe = () => () => {};

export function TestPlan({ notes, progressKey }: { notes: string; progressKey: string }) {
  const parts = notes.split(/^[ \t]*[-*] \[ \][ \t]+(.+)$/gm);
  // Keep the original split indices: existing checkmarks use them as storage keys.
  const tasks = parts.flatMap((part, index) => index % 2 && part.trim() ? [index] : []);
  const [changes, setChanges] = useState<Record<string, boolean>>({});
  const saved = useSyncExternalStore(subscribe, () => {
    try {
      return parts.map((_, index) => index % 2 && localStorage.getItem(`${progressKey}:${index}`) === "1" ? "1" : "0").join("");
    } catch { return ""; }
  }, () => "");
  const checked = (index: number) => changes[`${progressKey}:${index}`] ?? saved[index] === "1";
  const completed = tasks.filter(checked).length;

  function toggle(index: number, value: boolean) {
    const key = `${progressKey}:${index}`;
    setChanges(previous => ({ ...previous, [key]: value }));
    try {
      if (value) localStorage.setItem(key, "1");
      else localStorage.removeItem(key);
    } catch { /* Private browsing can disable storage. Keep this session usable. */ }
  }

  return (
    <section className="border-t border-foreground/20 py-6 xl:border-0 xl:pt-0">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className={`${styles.display} flex items-center gap-2 text-[clamp(1.375rem,6.5vw,1.875rem)]`}>
          <span className="brand-sun" aria-hidden="true" />
          What to test
        </h2>
        {tasks.length > 0 && (
          <div className="min-w-16 shrink-0 text-right text-sm font-bold text-muted-foreground tabular-nums">
            <span aria-live="polite" aria-atomic="true">{completed} of {tasks.length}<span className="sr-only"> tasks complete</span></span>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-foreground/15" aria-hidden="true">
              <div className="h-full rounded-full bg-[var(--sunset)] motion-safe:transition-[width]" style={{ width: `${completed / tasks.length * 100}%` }} />
            </div>
          </div>
        )}
      </div>
      <div className="text-base leading-6 [overflow-wrap:anywhere]">
        {parts.map((part, index) => !part.trim() ? null : index % 2 ? (
          <label key={index} className="flex min-h-11 cursor-pointer items-start gap-3 py-2.5">
            <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-primary"
              checked={checked(index)} onChange={event => toggle(index, event.currentTarget.checked)} />
            <span>{part.trim()}</span>
          </label>
        ) : <p key={index} className="py-1 whitespace-pre-wrap">{part.trim()}</p>)}
      </div>
      {tasks.length > 0 && <p className="mt-2 text-sm leading-5 text-muted-foreground">Checkmarks stay in this browser.</p>}
    </section>
  );
}
