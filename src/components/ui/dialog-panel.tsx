"use client";

import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/src/lib/utils";

type Props = {
  title: string;
  closeLabel: string;
  onDismiss: () => void;
  busy?: boolean;
  className?: string;
  children: ReactNode;
};

// Mount only while open. Closing before removal lets the browser restore trigger focus.
export function DialogPanel({ title, closeLabel, onDismiss, busy, className, children }: Props) {
  const titleId = useId();
  const panel = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const element = panel.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return <dialog ref={panel} aria-labelledby={titleId} onCancel={event => {
    event.preventDefault();
    if (!busy) onDismiss();
  }} className={cn("fixed inset-0 m-auto max-h-[92dvh] w-[min(42rem,94vw)] overflow-auto overscroll-contain rounded-2xl border border-border bg-card text-foreground shadow-xl backdrop:bg-black/70", className)}>
    <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border bg-card py-2 pr-2 pl-4 sm:pl-5">
      <h2 id={titleId} className="text-lg font-bold [overflow-wrap:anywhere]">{title}</h2>
      <button type="button" aria-label={closeLabel} disabled={busy} onClick={onDismiss}
        className="grid size-10 shrink-0 place-items-center rounded-lg hover:bg-muted disabled:opacity-50">
        <X aria-hidden="true" size={18} />
      </button>
    </header>
    {children}
  </dialog>;
}
