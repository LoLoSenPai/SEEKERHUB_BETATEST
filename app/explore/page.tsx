import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { IntentLink } from "@/src/components/layout/intent-link";
import { LinkProgress } from "@/src/components/layout/link-progress";
import { ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpRight, BadgeCheck, CircleCheck, SearchX, Smartphone, Wallet } from "lucide-react";
import { AppIcon } from "@/src/features/project-media/app-media";
import { PrivateMediaImage } from "@/src/features/project-media/private-media-image";
import { BetaFrame } from "@/src/features/betas/beta-frame";
import { audiences, categories, exploreFilters, exploreUrl, type BetaCard } from "@/src/features/betas/catalog";
import { ExploreTools } from "@/src/features/betas/explore-tools";
import { getExplore, getExploreWallet } from "@/src/features/betas/queries";
import { publicShareMetadata } from "@/src/lib/public-share";
import { getSession } from "@/src/lib/session";
import styles from "@/src/features/betas/explore.module.css";

export function generateMetadata(): Metadata {
  return publicShareMetadata("explore");
}

function Listing({ beta, wide = false, feature = false, lazy = false }: { beta: BetaCard; wide?: boolean; feature?: boolean; lazy?: boolean }) {
  const banner = beta.media.find(m => m.kind === "BANNER");
  const Gate = beta.audience === "SGT" ? BadgeCheck : beta.audience === "WALLET" ? Wallet : Smartphone;
  const fallback = <div className={styles.coverType} aria-hidden="true">{beta.name.slice(0, 1)}</div>;
  return <article className={styles.listing} data-wide={wide}>
    <IntentLink href={"/beta/" + beta.id} data-traffic="listing" aria-label={"View " + beta.name + " beta"} className={styles.card}>
      <div className={styles.cover} data-category={beta.category}>
        {banner ? <PrivateMediaImage id={banner.id} src={banner.url} alt="" width={banner.width} height={banner.height} lazy={lazy} fallback={fallback} /> : fallback}
        {feature && <span className={styles.featured}>Featured beta</span>}
      </div>
      <div className={styles.copy}>
        <div className={styles.identity}>
          <AppIcon media={beta.media} name={beta.name} className={styles.icon} lazy={lazy} />
          <div>
            <div className={styles.kicker}>{categories[beta.category]}</div>
            <h3>{beta.name}</h3>
            <p className={styles.publisher}>by {beta.publisherName}</p>
          </div>
        </div>
        <p className={styles.description}>{beta.description || beta.testingFocus}</p>
        <div className={styles.facts}>
          <span><Gate size={16} aria-hidden="true" />{audiences[beta.audience]}</span>
          <span><ArrowDownToLine size={15} aria-hidden="true" />{beta.size}</span>
        </div>
        <div className={styles.cardBottom}>
          {beta.joined ? <span><CircleCheck size={16} aria-hidden="true" />Joined</span> :
            <span>{beta.remaining !== null ? beta.remaining + (beta.remaining === 1 ? " spot left" : " spots left") : "Open to testers"}</span>}
          <span className={styles.open}>{beta.joined ? "View beta" : "See details"}<ArrowUpRight size={17} aria-hidden="true" /><LinkProgress label={beta.name} /></span>
        </div>
      </div>
    </IntentLink>
  </article>;
}

export default async function ExplorePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [session, params] = await Promise.all([getSession(), searchParams]);
  const filters = exploreFilters(params);
  const [results, wallets] = await Promise.all([
    getExplore(filters, session?.user.id),
    session ? getExploreWallet(session.user.id) : [],
  ]);
  if (!results) notFound();
  const { cards, page, pages, count } = results;
  const filtered = Boolean(filters.category || filters.access || filters.q);
  const spotlight = page === 1 && !filtered && cards[0]?.featured ? cards[0] : null;
  const regular = spotlight ? cards.slice(1) : cards;
  const path = exploreUrl(filters);

  return <BetaFrame session={session} wallets={wallets} path={path}>
    <section className={styles.intro}>
      <div>
        <h1>Explore <em>betas.</em></h1>
        <p>Browse Android betas from the Solana Mobile community without an account. Only some require a wallet or a Seeker Genesis Token to join.</p>
      </div>
      <Image src="/images/explore.webp" width={1280} height={358} alt="" unoptimized priority />
    </section>
    <ExploreTools key={path} filters={filters} />
    <section aria-labelledby="results-title" className={styles.results}>
      <h2 id="results-title">
        {filtered ? "Search results" : "Open now"} <span className={styles.count}>{count}</span>
      </h2>
      {spotlight && <Listing beta={spotlight} wide feature />}
      {regular.length > 0 && <div className={styles.grid}>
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
