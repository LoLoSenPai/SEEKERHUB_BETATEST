import Form from "next/form";
import Link from "next/link";
import { LinkProgress } from "@/src/components/layout/link-progress";
import { ArrowLeft, ArrowRight, ArrowUpRight, FlaskConical, LockKeyhole, Search, SearchX, Store, X } from "lucide-react";
import explore from "@/src/features/betas/explore.module.css";
import catalogStyles from "@/src/features/betas/explore-catalog.module.css";
import type { getStoreCatalog } from "./catalog";
import { ListingBanner, ListingIcon } from "./listing-media";
import styles from "./explore-store.module.css";

type Catalog = Awaited<ReturnType<typeof getStoreCatalog>>;

export function storeUrl(q = "", page = 1) {
  const params = new URLSearchParams({ view: "store" });
  if (q) params.set("q", q);
  if (page > 1) params.set("page", String(page));
  return "/explore?" + params.toString();
}

export function ExploreHeader({ current, showViews = true }: { current: "betas" | "store"; showViews?: boolean }) {
  const store = current === "store";
  return <header className={styles.intro} data-store={store}>
    {showViews && <nav aria-label="Explore views" className={styles.views}>
      <Link href="/explore" prefetch={false} aria-current={!store ? "page" : undefined}>
        <FlaskConical size={18} aria-hidden />Betas
      </Link>
      <Link href={storeUrl()} prefetch={false} aria-current={store ? "page" : undefined}>
        <Store size={18} aria-hidden />Store apps
      </Link>
    </nav>}
    {store ? <div>
      <h1>Live <em>apps.</em></h1>
      <p>Talk privately with the developers of apps on the Solana Mobile dApp Store.</p>
    </div> : <div>
      <h1>Join a <em>beta.</em></h1>
      <p>Try Android apps before launch. Browse without signing in.</p>
    </div>}
    <span aria-hidden="true" className={styles.art}>{store && <span className={styles.bubble}><i /><i /><i /></span>}</span>
  </header>;
}

function StoreCard({ app, wide }: { app: Catalog["cards"][number]; wide: boolean }) {
  // The catalog uses the package as a last resort when the listing has no title.
  const name = app.name === app.packageName ? app.packageName.split(".").at(-1) || "Store app" : app.name;
  return <article className={catalogStyles.listing} data-wide={wide}>
    <Link href={"/live/" + app.id} prefetch={false} className={catalogStyles.card}
      aria-labelledby={`name-${app.id} feedback-${app.id}`}>
      <div className={catalogStyles.cover}><ListingBanner src={app.listingBanner} card /></div>
      <div className={catalogStyles.copy}>
        <div className={catalogStyles.identity}>
          <ListingIcon src={app.listingIcon} name={name} />
          <div>
            <span className={catalogStyles.status}><Store size={14} aria-hidden />Live on the Store</span>
            <h3 id={"name-" + app.id} dir="auto">{name}</h3>
          </div>
        </div>
        {app.listingDescription && <p className={explore.description} dir="auto">{app.listingDescription}</p>}
        <div className={catalogStyles.actions}>
          <span className={catalogStyles.feedback} id={"feedback-" + app.id}>
            <LockKeyhole size={16} aria-hidden />Give private feedback<ArrowUpRight size={17} aria-hidden /><LinkProgress label={name} />
          </span>
        </div>
      </div>
    </Link>
  </article>;
}

export function StoreResults({ catalog }: { catalog: Catalog }) {
  const { cards, count, q, page, pages } = catalog;
  return <section aria-labelledby="results-title" className={explore.results}>
    <div className={styles.toolbar}>
      <Form key={storeUrl(q, page)} action="/explore" prefetch={false} role="search" aria-label="Find a Store app" className={explore.search}>
        <input type="hidden" name="view" value="store" />
        <Search size={18} aria-hidden />
        <input type="search" name="q" maxLength={80} defaultValue={q} aria-label="Search by app name or package" placeholder="Search Store apps" />
        {q && <Link href={storeUrl()} prefetch={false} aria-label="Clear search" className={styles.clear}><X size={17} aria-hidden /></Link>}
        <button type="submit" aria-label="Search"><ArrowRight size={18} aria-hidden /></button>
      </Form>
      <h2 id="results-title">
        {q ? "Search results" : "Open for feedback"} <span className={explore.count}>{count}</span>
      </h2>
    </div>
    {cards.length > 0 ? <div className={explore.grid}>
      {cards.map(app => <StoreCard app={app} wide={count === 1} key={app.id} />)}
    </div> : <div className={explore.empty}>
      {q && <SearchX size={32} aria-hidden />}
      <h3>{q ? "No matching Store apps" : "No Store apps yet"}</h3>
      <p>{q ? "Try another app name." : "Check back when publishers open their apps for private feedback."}</p>
      {q && <Link href={storeUrl()} prefetch={false}>Show all Store apps<ArrowRight size={18} aria-hidden /></Link>}
    </div>}
    {pages > 1 && <nav aria-label="Results pages" className={explore.pagination}>
      {page > 1 && <Link href={storeUrl(q, page - 1)} prefetch={false}><ArrowLeft size={16} aria-hidden />Previous</Link>}
      <span>{page} / {pages}</span>
      {page < pages && <Link href={storeUrl(q, page + 1)} prefetch={false}>Next<ArrowRight size={16} aria-hidden /></Link>}
    </nav>}
  </section>;
}
