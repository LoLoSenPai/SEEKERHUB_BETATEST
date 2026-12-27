import Link from "next/link";
import { Link2 } from "lucide-react";
import { LinkProgress } from "@/src/components/layout/link-progress";
import type { releaseSharing } from "./share";
import { ShareControls } from "./share-controls";

export function ReleaseSharing({ sharing, href, title, compact = false }: {
  sharing: ReturnType<typeof releaseSharing>;
  href: string;
  title: string;
  compact?: boolean;
}) {
  if (sharing.kind === "unavailable") return null;
  if (sharing.kind === "needs-link") return <Link href={href} className="inline-flex min-h-11 items-center gap-3 font-bold underline underline-offset-4 hover:text-brand xl:gap-5 xl:text-xl">
    <Link2 aria-hidden="true" className="size-5 -rotate-45 xl:size-7" />Create invite link<LinkProgress label="invite links" />
  </Link>;
  return <section className="min-w-0 rounded-xl bg-surface p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="flex min-w-0 items-center gap-2 text-base font-bold"><Link2 className="size-5 shrink-0 text-brand" />{title}</h2>
      <Link className="text-sm font-semibold text-brand hover:underline" href={href}>Manage links</Link>
    </div>
    <p className="mt-2 break-words text-sm leading-6 text-muted-foreground">
      {sharing.kind === "direct" ? "Share this release link directly. Testers must sign in and meet the access requirements."
        : <><strong className="text-foreground">{sharing.label}</strong> · {sharing.scope}
          {sharing.remaining === null ? " · Unlimited places" : ` · ${sharing.remaining} places left`}
          {sharing.expiresAt ? ` · Closes ${sharing.expiresAt.toISOString().slice(0, 16).replace("T", " ")} UTC` : null}</>}
    </p>
    <div className="mt-4 flex min-w-0 flex-wrap items-center gap-3">
      {!compact && <code className="min-w-0 flex-[1_1_16rem] select-all break-all rounded-xl border border-border bg-card p-3 text-xs">{sharing.url}</code>}
      <ShareControls key={sharing.url} url={sharing.url} direct={sharing.kind === "direct"} />
    </div>
  </section>;
}
