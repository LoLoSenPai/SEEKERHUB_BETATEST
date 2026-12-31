import Link from "next/link";
import { ChevronDown, Store } from "lucide-react";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { storeLabel, type StoreSummary } from "./summaries";
import { DisconnectStore } from "./disconnect";
import { ListingBanner, ListingDetails, ListingIcon } from "./listing-media";
import { LiveVisibility } from "./live-visibility";
import { RefreshMetadata } from "./refresh-metadata";

export function StorePanel({ link, hideIdentity = false }: { link: StoreSummary; hideIdentity?: boolean }) {
  const active = link.status === "ACTIVE";
  const pending = link.status === "PENDING";
  return <section aria-label="Store connection" className="mb-5 grid min-w-0 grid-cols-1 gap-3 rounded-2xl border border-border bg-linear-to-br from-brand-soft to-card p-4 sm:px-5 [overflow-wrap:anywhere]">
    <div className="flex items-center gap-3">
      {active && !hideIdentity && <ListingIcon src={link.listingIcon} name={link.listingName || link.packageName} />}
      <div className="min-w-0">
        <h2 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">
          <Store size={16} aria-hidden className="text-brand" />Solana dApp Store
          <span className="break-all font-mono text-xs">v{link.version}</span>
          <span className="rounded-full bg-background px-2 py-0.5 text-xs text-brand">{storeLabel(link)}</span>
        </h2>
        {!hideIdentity && link.listingName && <p dir="auto" className="line-clamp-1 font-bold">{link.listingName}</p>}
        {(!active || !link.listingName) && <p className="break-all font-mono text-xs text-muted-foreground">{link.packageName}</p>}
      </div>
    </div>
    {active ? <LiveVisibility key={link.revision} link={link} allowPublic={openBetasEnabled()} /> :
      <p className="max-w-xl text-sm leading-6">{pending
        ? "We need to confirm the publisher matches the Store listing. The feedback page stays private during this check."
        : link.reason === "DECLINED" ? "Request declined. Check the app and publisher wallet before resubmitting."
        : link.status === "SUSPENDED" ? "Verification changed. Check the publisher and Store listing before reconnecting."
        : "Store feedback is disconnected. Your beta builds are unchanged."}</p>}
    <div className="flex flex-wrap items-start gap-x-3 gap-y-2 border-t border-border pt-2">
      {active && <details className="group mr-auto min-w-0 text-sm open:basis-full">
        <summary className="flex min-h-10 w-fit cursor-pointer items-center gap-2 font-semibold text-brand hover:underline focus-visible:outline-brand">
          Store details <ChevronDown size={16} aria-hidden className="group-open:rotate-180" />
        </summary>
        <div className="flow-root space-y-2 pb-2">
          {link.listingBanner && <div className="mb-2 empty:hidden sm:float-right sm:ml-5 sm:w-2/5 sm:max-w-xs">
            <ListingBanner src={link.listingBanner} />
          </div>}
          {link.listingName && <p className="break-all font-mono text-xs text-muted-foreground">{link.packageName}</p>}
          <ListingDetails description={link.listingDescription} screenshots={link.listingScreenshots} />
        </div>
      </details>}
      {active && <RefreshMetadata key={link.projectId} projectId={link.projectId} revision={link.revision} stale={link.stale} />}
      {active || pending ? <div role="group" aria-label={pending ? "Store request" : "Store disconnection"}
        className="min-w-0 border-danger/30 max-sm:basis-full max-sm:border-t max-sm:pt-2 sm:border-l sm:pl-3 [&>button]:border-danger/50 [&>button]:text-danger [&>button:hover]:bg-danger/10 [&_button]:px-3 [&_div.flex]:flex-wrap">
        <DisconnectStore projectId={link.projectId} revision={link.revision} pending={pending} />
      </div> :
        <Link href="/builder/import" className="font-semibold text-brand hover:underline">Reconnect app</Link>}
    </div>
  </section>;
}
