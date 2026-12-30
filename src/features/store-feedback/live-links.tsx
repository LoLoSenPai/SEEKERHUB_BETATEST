import Link from "next/link";
import { ArrowRight, Store } from "lucide-react";
import { LinkProgress } from "@/src/components/layout/link-progress";
import { ListingIcon } from "./listing-media";
import type { LiveLink } from "./catalog";
import { InboxRefresh } from "./inbox-refresh";

export function StoreActivity({ link, publisher = false, compact = false }: {
  link: LiveLink; publisher?: boolean; compact?: boolean;
}) {
  const title = compact ? "Store feedback" : link.name;
  const version = /^\d/.test(link.version) ? "v" + link.version : link.version;
  const retestsOnly = !publisher && link.retests > 0 && link.retests === link.needsReply;
  return <Link href={"/live/" + link.liveId} prefetch={false} aria-label={compact ? title + " for " + link.name : title}
    aria-describedby={"activity-" + link.liveId}
    className={`group flex min-w-0 items-center gap-3 text-sm transition-colors ${compact
      ? "min-h-14 border-t border-border py-3 hover:text-brand"
      : "rounded-xl border border-border bg-card p-4 hover:border-brand"}`}>
    {compact ? <Store aria-hidden className="size-4 shrink-0 text-brand" /> : <ListingIcon src={link.icon} name={link.name} />}
    <div className="min-w-0 flex-1 space-y-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <bdi className={compact ? "font-bold" : "text-base font-bold [overflow-wrap:anywhere]"}>{title}</bdi>
        <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {!compact && "Store "}{version}
          {publisher && " · " + (link.visibility === "UNLISTED" ? "Unlisted" : link.isPublic ? "Public" : "Private")}
        </span>
      </div>
      <div id={"activity-" + link.liveId} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5 text-muted-foreground tabular-nums">
        {link.stale ? "Open to check for updates" : !link.total ? (publisher ? "No feedback yet" : "Invited · Give feedback") : <>
          {link.unread > 0 && <strong className="rounded-md bg-brand-soft px-2 py-0.5 text-brand">{link.unread} unread</strong>}
          {link.needsReply > 0 && <strong className="rounded-md border border-border px-2 py-0.5 font-semibold text-foreground">
            {link.needsReply} {retestsOnly ? "ready to retest" : link.needsReply === 1 ? "needs a reply" : "need a reply"}
          </strong>}
          {link.retests > 0 && !retestsOnly && <span>
            {publisher ? `${link.retests} awaiting retest` : `incl. ${link.retests} ready to retest`}
          </span>}
          {!link.unread && !link.needsReply && <span>{link.total} {link.total === 1 ? "report" : "reports"}</span>}
          {link.fixed > 0 && <span>{link.fixed} {link.fixed === 1 ? "fix" : "fixes"} confirmed</span>}
        </>}
      </div>
    </div>
    <span className="shrink-0 text-brand has-[.link-progress]:[&>svg]:hidden">
      <ArrowRight size={17} aria-hidden="true" /><LinkProgress label={title} />
    </span>
  </Link>;
}

export function LiveLinks({ links, publisher = false }: { links: LiveLink[]; publisher?: boolean }) {
  if (!links.length) return null;
  return <section className="mt-5 mb-6 space-y-3">
    {links.some(link => link.stale) && <InboxRefresh publisher={publisher} />}
    <h2 className="flex items-center gap-2 text-lg font-bold"><Store aria-hidden="true" className="text-brand" size={18} />Store feedback</h2>
    <div className={links.length === 1 ? "max-w-2xl" : "grid gap-3 sm:grid-cols-2 xl:grid-cols-3"}>
      {links.map(link => <StoreActivity key={link.liveId} link={link} publisher={publisher} />)}
    </div>
  </section>;
}
