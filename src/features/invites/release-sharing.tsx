import Link from "next/link";
import { ArrowRight, Link2 } from "lucide-react";
import { buttonVariants } from "@/src/components/ui/button";
import type { releaseSharing } from "./share";
import { ShareControls } from "./share-controls";

export function ReleaseSharing({ sharing, href, title, compact = false }: {
  sharing: ReturnType<typeof releaseSharing>;
  href: string;
  title: string;
  compact?: boolean;
}) {
  if (sharing.kind === "unavailable") return null;
  const needsLink = sharing.kind === "needs-link";
  return <section className="min-w-0 rounded-2xl border border-brand/15 bg-brand-soft p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="flex min-w-0 items-center gap-2 text-base font-bold"><Link2 className="size-5 shrink-0 text-brand" />{title}</h2>
      {!needsLink ? <Link className="text-sm font-semibold text-brand hover:underline" href={href}>Manage links</Link> : null}
    </div>
    <p className="mt-2 break-words text-sm leading-6 text-muted-foreground">
      {needsLink ? "No shareable invitation for this audience. Create a link to invite new testers. Existing access is unchanged."
        : sharing.kind === "direct" ? "Share this release link directly. Testers must sign in and meet the access requirements."
        : <><strong className="text-foreground">{sharing.label}</strong> · {sharing.scope}
          {sharing.remaining === null ? " · Unlimited places" : ` · ${sharing.remaining} places left`}
          {sharing.expiresAt ? ` · Closes ${sharing.expiresAt.toISOString().slice(0, 16).replace("T", " ")} UTC` : null}</>}
    </p>
    <div className="mt-4 flex min-w-0 flex-wrap items-center gap-3">
      {needsLink ? <Link href={href} className={buttonVariants({size:"sm"})}>Create invite link <ArrowRight className="size-4" /></Link> :
        <>{!compact && <code className="min-w-0 flex-[1_1_16rem] select-all break-all rounded-xl border border-border bg-card p-3 text-xs">{sharing.url}</code>}
        <ShareControls key={sharing.url} url={sharing.url} direct={sharing.kind === "direct"} /></>}
    </div>
  </section>;
}
