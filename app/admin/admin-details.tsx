"use client";

import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

function clearConfirmations(container: HTMLElement) {
  for (const field of container.querySelectorAll<HTMLInputElement>("[data-admin-confirmation]")) {
    if (field.type === "checkbox") field.checked = false;
    else field.value = "";
  }
}

export function AdminDetails({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  return (
    <details
      className="group rounded-2xl border border-border bg-card open:border-brand"
      onToggle={({ currentTarget }) => {
        if (!currentTarget.open) clearConfirmations(currentTarget);
      }}
      onInput={({ target }) => {
        if (target instanceof HTMLInputElement && target.type === "number" && target.form) {
          clearConfirmations(target.form);
        }
      }}
    >
      <summary className="flex list-none items-center gap-3 rounded-2xl p-4 hover:bg-surface [&::-webkit-details-marker]:hidden">
        {summary}
        <ChevronDown aria-hidden className="size-5 shrink-0 text-brand group-open:rotate-180" />
      </summary>
      {children}
    </details>
  );
}
