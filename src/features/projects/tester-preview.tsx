"use client";

import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { DialogPanel } from "@/src/components/ui/dialog-panel";

export function TesterPreview({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);

  return <>
    <button type="button" aria-haspopup="dialog" className="mt-2 inline-flex min-h-11 items-center gap-1.5 text-base font-bold text-foreground underline underline-offset-4 hover:text-brand xl:text-lg"
      onClick={() => setOpen(true)}>
      Preview as tester <ArrowUpRight aria-hidden="true" size={17} />
    </button>
    {open && <DialogPanel title="Tester preview" closeLabel="Close preview" onDismiss={() => setOpen(false)}
      className="w-[min(30rem,92vw)]">
      <div className="min-w-0 space-y-4 p-5 [overflow-wrap:anywhere]">{children}</div>
    </DialogPanel>}
  </>;
}
