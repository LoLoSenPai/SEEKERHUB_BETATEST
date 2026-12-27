"use client";

import { useFormStatus } from "react-dom";
import { LoaderCircle } from "lucide-react";
import { switchWorkspaceAction } from "@/src/features/workspace/actions";
import type { Workspace } from "@/src/lib/workspace";
import { cn } from "@/src/lib/utils";

function WorkspaceOptions({ current }: { current?: Workspace }) {
  const { pending, data } = useFormStatus();
  return <>
    {([{ value: "publishing", label: "Publishing" }, { value: "testing", label: "Testing" }] as const).map(({ value, label }) =>
      <button key={value} name="workspace" value={value} type="submit" disabled={pending || current === value}
        aria-pressed={current === value}
        className={cn("flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-full px-1 text-[0.94rem] font-bold tracking-tight transition-colors disabled:cursor-default xl:min-h-11 xl:text-base",
          current === value ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
        {pending && data?.get("workspace") === value && <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />}{label}
      </button>)}
    <span role="status" className="sr-only">{pending ? "Opening workspace..." : ""}</span>
  </>;
}

export function WorkspaceSwitcher({ current }: { current?: Workspace }) {
  return <form action={switchWorkspaceAction} aria-label="Switch workspace" className="grid min-w-0 grid-cols-2 rounded-full border border-foreground/45 p-0.5">
    <WorkspaceOptions current={current} />
  </form>;
}
