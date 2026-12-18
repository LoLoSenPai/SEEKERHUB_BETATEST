"use client";

import { useFormStatus } from "react-dom";
import { Upload, Smartphone, LoaderCircle } from "lucide-react";
import { switchWorkspaceAction } from "@/src/features/workspace/actions";
import type { Workspace } from "@/src/lib/workspace";
import { cn } from "@/src/lib/utils";

function WorkspaceOptions({ current }: { current?: Workspace }) {
  const { pending } = useFormStatus();
  return <>
    {([{ value: "publishing", label: "Publishing", icon: Upload }, { value: "testing", label: "Testing", icon: Smartphone }] as const).map(({ value, label, icon: Icon }) =>
      <button key={value} name="workspace" value={value} type="submit" disabled={pending || current === value}
        aria-pressed={current === value}
        className={cn("flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-[10px] px-2 text-sm font-semibold tracking-tight transition xl:text-base disabled:cursor-default",
          current === value ? "bg-primary text-primary-foreground" : "hover:bg-muted", pending && "opacity-60")}>
        <Icon className="size-[1em] shrink-0" aria-hidden="true" />{label}
      </button>)}
    <span role="status" className="sr-only">{pending ? "Opening workspace..." : ""}</span>
    {pending ? <LoaderCircle className="absolute right-2 top-full mt-1 size-3 animate-spin" aria-hidden="true" /> : null}
  </>;
}

export function WorkspaceSwitcher({ current }: { current?: Workspace }) {
  return <form action={switchWorkspaceAction} aria-label="Switch workspace" className="relative grid min-w-0 grid-cols-[1.2fr_1fr] rounded-xl border border-foreground/60 p-0.5">
    <WorkspaceOptions current={current} />
  </form>;
}
