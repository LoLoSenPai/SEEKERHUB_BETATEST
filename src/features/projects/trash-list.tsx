"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AppWindow, ArchiveRestore, Clock3, HardDrive, Package, RefreshCw, Trash2 } from "lucide-react";
import { Button, buttonVariants } from "@/src/components/ui/button";
import { DialogPanel } from "@/src/components/ui/dialog-panel";
import { WorkspaceArt } from "@/src/components/brand/workspace-art";
import { formatBytes, formatRelativeCount } from "@/src/lib/utils";
import { changeTrashAction } from "./actions";
import type { TrashRef } from "./trash";

export type TrashItem = {
  ref: TrashRef; name: string; detail: string; until: number; bytes: number;
  builds: number; excluded: number; store: boolean;
};

function remaining(ms: number) {
  if (ms < 3_600_000) return "Less than an hour left";
  if (ms < 86_400_000) return formatRelativeCount(Math.floor(ms / 3_600_000), "hour") + " left";
  return formatRelativeCount(Math.ceil(ms / 86_400_000), "day") + " left";
}

function size(items: TrashItem[]) {
  return formatBytes(items.reduce((sum, item) => sum + item.bytes, 0));
}

export function TrashList({ items, initialTime }: { items: TrashItem[]; initialTime: number }) {
  const [tick, setTime] = useState(initialTime);
  const time = Math.max(initialTime, tick);
  const [selection, select] = useState<TrashItem[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const available = items.filter(item => item.until > time);
  const bulk = selection.length > 1;
  const deleting = selection.length > 0;
  useEffect(() => {
    const timer = setInterval(() => setTime(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  function choose(rows: TrashItem[]) {
    setError("");
    setNotice("");
    select(rows);
  }
  function submit(rows: TrashItem[], operation: "restore" | "purge", confirmation = "") {
    setError("");
    setNotice("");
    start(async () => {
      try {
        const result = await changeTrashAction(rows.map(row => row.ref), operation, confirmation);
        if (result.error) return setError(result.error);
        select([]);
        setNotice(operation === "restore" ? "Restored to My apps." : "Deletion queued. Space will be freed after cleanup.");
      } catch {
        setError("Connection interrupted. Refresh to check the status before trying again.");
      }
    });
  }
  const alert = error && <p role="alert" className="text-sm text-danger">{error}</p>;
  return <section aria-label="Trash contents" className="grid gap-4">
    {notice && <p role="status" className="text-sm font-semibold text-brand">{notice}</p>}
    {!deleting && alert}
    {!items.length ? <div className="grid justify-items-center gap-4 rounded-2xl border border-border bg-card px-6 py-12">
      <WorkspaceArt scene="trash" />
      <h2 className="text-lg font-bold">Trash is empty</h2>
      <Link href="/builder" className={buttonVariants({ variant: "outline" })}>Back to my apps</Link>
    </div> : <>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto flex items-center gap-2 font-semibold">
          <HardDrive size={19} className="text-brand" aria-hidden />{formatRelativeCount(items.length, "item")} in trash
          {items.some(item => item.bytes > 0) && <span className="text-sm font-normal text-muted-foreground">({size(items)})</span>}
        </h2>
        {available.length !== items.length && <Button variant="ghost" disabled={pending}
          onClick={() => start(() => router.refresh())}><RefreshCw size={15} aria-hidden />Refresh status</Button>}
        {!!available.length && <Button variant="outline" className="text-danger" disabled={pending}
          onClick={() => choose(available)}><Trash2 size={16} aria-hidden />Empty trash</Button>}
      </div>
      <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
        {items.map(item => {
          const project = item.ref.kind === "project";
          const Icon = project ? AppWindow : Package;
          const expired = item.until <= time;
          return <li key={item.ref.id} className="flex flex-wrap items-center gap-4 p-4 sm:p-5">
            <Icon className="text-brand" size={23} aria-hidden />
            <div className="min-w-0 flex-[1_1_12rem] [overflow-wrap:anywhere]">
              <h3 className="font-bold">{item.name}</h3>
              <p className="text-sm text-muted-foreground">{!project && "Build · "}{item.detail}</p>
              <p className="mt-1 text-sm">{[project && item.builds > 0 && formatRelativeCount(item.builds, "build"),
                item.bytes > 0 && formatBytes(item.bytes)].filter(Boolean).join(" · ")}</p>
              {!!item.excluded && <p className="text-xs text-muted-foreground">{formatRelativeCount(item.excluded, "build")} trashed separately, excluded from restore.</p>}
            </div>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Clock3 size={15} aria-hidden />
              {expired ? "Awaiting cleanup" : <time dateTime={new Date(item.until).toISOString()}>
                {remaining(item.until - time)}
              </time>}
            </div>
            {!expired && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <Button variant="secondary" disabled={pending} onClick={() => submit([item], "restore")}
                aria-label={`Restore ${item.name} ${item.detail}`}><ArchiveRestore size={16} aria-hidden />Restore</Button>
              <Button variant="ghost" className="text-danger" disabled={pending}
                aria-label={`Delete permanently: ${item.name} ${item.detail}`} onClick={() => choose([item])}>Delete permanently</Button>
            </div>}
          </li>;
        })}
      </ul>
    </>}
    {deleting && <DialogPanel title={bulk ? "Empty trash?" : "Delete permanently?"} closeLabel="Cancel deletion"
      busy={pending} onDismiss={() => choose([])} className="max-w-lg">
      <form className="grid gap-4 p-5 text-sm" onSubmit={event => {
        event.preventDefault();
        submit(selection, "purge", bulk ? String(new FormData(event.currentTarget).get("confirmation")) : "DELETE");
      }}>
        <ul className="max-h-44 space-y-2 overflow-auto">
          {selection.map(row => <li key={row.ref.id} className="[overflow-wrap:anywhere]">
            <strong>{row.name}</strong> · {row.detail} {row.ref.kind === "project" && row.builds > 0 && " · " + formatRelativeCount(row.builds, "build")}
          </li>)}
        </ul>
        <p>These items and their feedback will no longer be recoverable.
          {selection.some(row => row.bytes > 0) && " Cleanup will free " + size(selection) + "."}</p>
        {selection.some(row => row.store) && <p>This also removes Store conversations from SeekerHub. Your app stays on the dApp Store.</p>}
        {bulk && <label>Type <strong>DELETE</strong> to confirm
          <input required name="confirmation" pattern="DELETE" autoComplete="off" disabled={pending}
            className="mt-2 h-11 w-full rounded-xl border border-border bg-background px-3" /></label>}
        {alert}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={pending} onClick={() => choose([])}>Cancel</Button>
          <Button type="submit" variant="danger" disabled={pending}>{pending ? "Deleting..." : "Delete permanently"}</Button>
        </div>
      </form>
    </DialogPanel>}
  </section>;
}
