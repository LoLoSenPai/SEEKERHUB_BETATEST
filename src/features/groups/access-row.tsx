"use client";

import { ChevronDown } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { PendingSubmitButton } from "@/src/components/ui/pending-submit-button";

type Props = {
  label: string;
  status?: string;
  action: (data: FormData) => void | Promise<void>;
  children: ReactNode;
  button: string;
  pendingLabel: string;
  confirmation: { name: string; value: string; text: string };
  danger?: boolean;
  disabled?: boolean;
};

export function AccessRow({ label, status, action, children, button, pendingLabel, confirmation, danger, disabled }: Props) {
  const row = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const form = useRef<HTMLFormElement>(null);
  return (
    <details ref={row} className="group/row min-w-0 border-t border-border text-sm"
      onToggle={event => { if (!event.currentTarget.open) form.current?.reset(); }}>
      <summary ref={summary} className="flex min-h-14 cursor-pointer list-none flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <bdi className="font-semibold">{label}</bdi>
          {status && <span className="block text-xs text-muted-foreground">{status}</span>}
        </span>
        <span className="flex items-center gap-1 font-semibold">
          {button}<ChevronDown size={16} aria-hidden="true" className="group-open/row:rotate-180" />
        </span>
      </summary>
      <form ref={form} action={action} className="mb-3 grid gap-3 rounded-xl bg-muted p-3">
        {children}
        <label className="flex cursor-pointer items-start gap-3 leading-5">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-brand"
            name={confirmation.name} value={confirmation.value} required />
          <span className="min-w-0 [overflow-wrap:anywhere]"><bdi className="font-semibold">{label}</bdi>: {confirmation.text}</span>
        </label>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <button type="button" className="min-h-11 cursor-pointer px-2 font-semibold" onClick={() => {
            if (row.current) row.current.open = false;
            summary.current?.focus();
          }}>Cancel</button>
          <PendingSubmitButton disabled={disabled} variant={danger ? "danger" : "primary"}
            idleLabel={button} pendingLabel={pendingLabel} />
        </div>
      </form>
    </details>
  );
}
