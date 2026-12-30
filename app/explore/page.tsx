import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { IntentLink } from "@/src/components/layout/intent-link";
import { LinkProgress } from "@/src/components/layout/link-progress";
import { ArrowLeft, ArrowRight, ArrowUpRight, BadgeCheck, CircleCheck, FlaskConical, SearchX, Smartphone, Star, Wallet } from "lucide-react";
import { AppIcon } from "@/src/features/project-media/app-media";
import { PrivateMediaImage } from "@/src/features/project-media/private-media-image";
import { BetaFrame } from "@/src/features/betas/beta-frame";
import { audiences, categories, exploreFilters, exploreUrl, type BetaCard } from "@/src/features/betas/catalog";
import { ExploreTools } from "@/src/features/betas/explore-tools";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { getExplore, getExploreWallet } from "@/src/features/betas/queries";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { ExploreHeader, StoreResults, storeUrl } from "@/src/features/store-feedback/explore-store";
import { publicShareMetadata } from "@/src/lib/public-share";
import { getClientEnv } from "@/src/lib/env";
import { getSession } from "@/src/lib/session";
import styles from "@/src/features/betas/explore.module.css";
import catalogStyles from "@/src/features/betas/explore-catalog.module.css";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  if (!openBetasEnabled() || !isStoreImportEnabled() || (await searchParams).view !== "store") {
    return publicShareMetadata("explore");
  }
  const url = new URL(storeUrl(), getClientEnv().NEXT_PUBLIC_APP_URL).href;
  const copy = {
    title: "Store app feedback | SeekerHub",
    description: "Find apps on the Solana Mobile dApp Store and send private feedback directly to their publishers.",
  };
  return {
    ...copy, openGraph: { ...copy, url, type: "website", siteName: "SeekerHub" },
    twitter: { ...copy, card: "summary" },
  };
}

function Listing({ beta, wide = false, feature = false, lazy = false }: { beta: BetaCard; wide?: boolean; feature?: boolean; lazy?: boolean }) {
  const banner = beta.media.find(m => m.kind === "BANNER");
  const Gate = beta.audience === "SGT" ? BadgeCheck : beta.audience === "WALLET" ? Wallet : Smartphone;
  const Mark = feature ? Star : FlaskConical;
  return <article className={catalogStyles.listing} data-wide={wide}>
    <IntentLink href={"/beta/" + beta.id} data-traffic="listing" aria-label={"View " + beta.name + " beta"}
      aria-describedby={"access-" + beta.id} className={catalogStyles.card}>
      {banner && <div className={catalogStyles.cover}>
        <PrivateMediaImage key={banner.id} id={banner.id} src={banner.url} alt="" width={banner.width} height={banner.height} lazy={lazy} />
      </div>}
      <div className={catalogStyles.copy}>
        <div className={catalogStyles.identity}>
          {beta.media.some(item => item.kind === "ICON")
            ? <AppIcon media={beta.media} name={beta.name} lazy={lazy} />
            : <span aria-hidden className={catalogStyles.initial}>{Array.from(beta.name)[0]}</span>}
          <div>
            <span className={catalogStyles.status}><Mark size={14} aria-hidden />{feature ? "Featured beta" : "APK beta"}</span>
            <h3 dir="auto">{beta.name}</h3>
            <p className={catalogStyles.publisher}>{categories[beta.category]} &middot; by <bdi>{beta.publisherName}</bdi></p>
          </div>
        </div>
        <p className={styles.description} dir="auto">{beta.description || beta.testingFocus}</p>
        <div className={catalogStyles.actions} id={"access-" + beta.id}>
          <div className={catalogStyles.access}>
            {beta.joined ? <span><CircleCheck size={16} aria-hidden />Joined</span> :
              <span><Gate size={16} aria-hidden />{audiences[beta.audience]}</span>}
            {!beta.joined && beta.remaining != null &&
              <span>{beta.remaining === 1 ? "1 spot left" : beta.remaining + " spots left"}</span>}
          </div>
          <span className={catalogStyles.cta}>{beta.joined ? "View beta" : "Join beta"}<ArrowUpRight size={17} aria-hidden /><LinkProgress label={beta.name} /></span>
        </div>
      </div>
    </IntentLink>
  </article>;
}

export default async function ExplorePage({ searchParams }: Props) {
  if (!openBetasEnabled()) notFound();
  const [session, params] = await Promise.all([getSession(), searchParams]);
  const storeEnabled = isStoreImportEnabled();
  const walletRequest = session ? getExploreWallet(session.user.id) : [];
  if (storeEnabled && params.view === "store") {
    const [catalog, wallets] = await Promise.all([
      import("@/src/features/store-feedback/catalog").then(({ getStoreCatalog }) => getStoreCatalog(params)),
      walletRequest,
    ]);
    return <BetaFrame session={session} wallets={wallets} path={storeUrl(catalog.q, catalog.page)}>
      <ExploreHeader current="store" />
      <StoreResults catalog={catalog} />
    </BetaFrame>;
  }

  const filters = exploreFilters(params);
  const [results, wallets] = await Promise.all([
    getExplore(filters, session?.user.id),
    walletRequest,
  ]);
  if (!results) notFound();
  const { cards, page, pages, count } = results;
  const filtered = Boolean(filters.category || filters.access || filters.q);
  const spotlight = page === 1 && !filtered && cards[0]?.featured ? cards[0] : null;
  const regular = spotlight ? cards.slice(1) : cards;
  const path = exploreUrl(filters);

  return <BetaFrame session={session} wallets={wallets} path={path}>
    <ExploreHeader current="betas" showViews={storeEnabled} />
    <ExploreTools key={path} filters={filters} />
    <section aria-labelledby="results-title" className={styles.results}>
      <h2 id="results-title">
        {filtered ? "Search results" : "Open now"} <span className={styles.count}>{count}</span>
      </h2>
      {cards.length > 0 && <div className={styles.grid}>
        {spotlight && <Listing beta={spotlight} wide feature />}
        {regular.map((beta, index) => <Listing key={beta.id} beta={beta} wide={count === 1} lazy={index >= (spotlight ? 0 : 3)} />)}
      </div>}
      {!count && <div className={styles.empty}>
        {filtered && <SearchX size={32} aria-hidden="true" />}
        <h3>{filtered ? "No matching betas" : "No open betas right now"}</h3>
        <p>{filtered ? "Try a different search or remove the filters." : "Check back when the next build is ready, or open a private invitation from a developer."}</p>
        <Link href={filtered ? "/explore" : "/builder/apps/new"} prefetch={false} data-traffic={filtered ? undefined : "publish"}>{filtered ? "Clear filters" : "Publish your own beta"}<ArrowRight size={18} aria-hidden="true" /></Link>
      </div>}
      {pages > 1 && <nav aria-label="Results pages" className={styles.pagination}>
        {page > 1 && <Link href={exploreUrl({ ...filters, page: page - 1 })}><ArrowLeft size={16} aria-hidden="true" />Previous</Link>}
        <span>{page} / {pages}</span>
        {page < pages && <Link href={exploreUrl({ ...filters, page: page + 1 })}>Next<ArrowRight size={16} aria-hidden="true" /></Link>}
      </nav>}
    </section>
    <div className="mt-6 text-center text-sm">
      <Link href="/contact" prefetch={false} className="font-semibold text-brand underline underline-offset-4">Give SeekerHub feedback</Link>
    </div>
  </BetaFrame>;
}
