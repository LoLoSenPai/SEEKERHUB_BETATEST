import Link from "next/link";
import { buttonVariants } from "@/src/components/ui/button";
import { getImpact } from "@/src/features/impact/queries";
import {
  actionNote, cohortMetrics, communityMetrics, communityNote, impactMetrics, periods, trafficNote, type ImpactReport,
} from "@/src/features/impact/report";
import { requireAdminSession } from "@/src/lib/session";

type Props = { searchParams: Promise<{ days?: string | string[] }> };
const number = new Intl.NumberFormat("en-US");
const format = (value: bigint) => number.format(value);

function Cohort({ totals }: Pick<ImpactReport, "totals">) {
  const rate = totals.accounts ? Number(totals.activated) / Number(totals.accounts) : null;
  return <section className="glass-panel grid gap-6 p-5 sm:p-7 md:grid-cols-[2fr_3fr]">
    <div>
      <h2 className="text-xl font-semibold">New account activation</h2>
      <p className="mt-4 text-4xl font-semibold tabular-nums text-brand">
        {rate === null ? "No signups" : rate.toLocaleString("en-US", { style: "percent", maximumFractionDigits: 1 })}
      </p>
      <p className="mt-2 text-sm">{format(totals.activated)} of {format(totals.accounts)} new accounts reached at least one milestone.</p>
      <p className="mt-3 text-sm text-muted-foreground">Both roles count once. Recent signups have had less time to activate.</p>
    </div>
    <dl className="divide-y divide-border">
      {(Object.keys(cohortMetrics) as (keyof typeof cohortMetrics)[]).map(key =>
        <div key={key} className="flex items-center justify-between gap-4 py-2 first:pt-0 last:pb-0">
          <dt className="text-sm font-semibold">{cohortMetrics[key][0]}
            <span className="block text-xs font-normal text-muted-foreground">{cohortMetrics[key][1]}</span>
          </dt>
          <dd className="shrink-0 text-lg font-semibold tabular-nums">{format(totals[key])}</dd>
        </div>)}
    </dl>
  </section>;
}

function Acquisition({ traffic }: Pick<ImpactReport, "traffic">) {
  return <section className="grid gap-4">
    <div>
      <h2 className="text-xl font-semibold">Public traffic</h2>
      <p className="mt-1 text-sm text-muted-foreground">{trafficNote}</p>
    </div>
    <div className="grid gap-4 md:grid-cols-3">
      {(["views", "clicks"] as const).map(kind =>
        <div key={kind} className="glass-panel p-5">
          <h3 className="section-eyebrow">{kind === "views" ? "Page views" : "Intent clicks"}</h3>
          <p className="mt-2 text-3xl font-semibold tabular-nums">{format(traffic[kind])}</p>
          <dl className="mt-4 grid gap-3">
            {traffic.bySurface.filter(item => item.surface.startsWith("click-") === (kind === "clicks")).map(item =>
              <div key={item.surface} className="grid grid-cols-[1fr_auto] items-center gap-1 text-sm">
                <dt>{item.label}</dt>
                <dd className="font-semibold tabular-nums">{format(item.total)}</dd>
                <div aria-hidden className="col-span-2 h-1 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-brand" style={{
                    width: `${traffic[kind] ? 100 * Number(item.total) / Number(traffic[kind]) : 0}%`,
                  }} />
                </div>
              </div>)}
          </dl>
        </div>)}
      <div className="glass-panel p-5">
        <table className="w-full text-right text-sm tabular-nums">
          <caption className="section-eyebrow mb-4 text-left">On-page source</caption>
          <thead className="text-muted-foreground"><tr>
            <th scope="col" className="text-left">Source</th><th scope="col">Views</th><th scope="col">Clicks</th>
          </tr></thead>
          <tbody>{traffic.bySource.map(row =>
            <tr key={row.source} className="border-t border-border">
              <th scope="row" className="py-2 text-left font-medium">{row.source}</th>
              <td>{format(row.views)}</td><td>{format(row.clicks)}</td>
            </tr>)}</tbody>
        </table>
        {!traffic.bySource.length && <p className="mt-4 text-sm text-muted-foreground">No traffic recorded yet.</p>}
      </div>
    </div>
    <p className="text-xs text-muted-foreground">Home, Explore, Sign in and Sign up only. Counts start when tracking is enabled and exclude privacy opt-outs. Sources do not follow users between pages.</p>
  </section>;
}

export default async function ImpactPage({ searchParams }: Props) {
  await requireAdminSession();
  const { period, totals, traffic } = await getImpact((await searchParams).days);
  return <main className="page-shell pb-12 [overflow-wrap:anywhere]">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <Link href="/admin" className="text-sm font-bold text-brand hover:underline">Back to admin</Link>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Community impact</h1>
        <p className="mt-2 text-sm text-muted-foreground">{period.start.toISOString().slice(0, 10)} to {period.today}, {period.now.toISOString().slice(11, 16)} UTC. Today is partial.</p>
      </div>
      <div className="flex flex-wrap gap-3">
        <nav className="flex gap-1" aria-label="Reporting period">
          {periods.map(days => <Link key={days} href={`/admin/impact?days=${days}`} prefetch={false}
            className={buttonVariants({ variant: days === period.days ? "primary" : "outline", size: "sm" })}
            aria-current={days === period.days ? "page" : undefined}>{days}d</Link>)}
        </nav>
        <a href={`/admin/impact/export?days=${period.days}`} className="inline-flex h-10 items-center rounded-xl bg-brand px-4 text-sm font-bold text-background hover:opacity-85">Export CSV</a>
      </div>
    </header>
    <section className="glass-panel border-brand/40 bg-linear-to-br from-brand-soft to-surface p-5 sm:p-7">
      <h2 className="text-xl font-semibold">Community testing</h2>
      <p className="mt-1 text-sm text-muted-foreground">{communityNote}</p>
      <dl className="mt-5 grid grid-cols-2 gap-5 lg:grid-cols-4">
        {(Object.keys(communityMetrics) as (keyof typeof communityMetrics)[]).map(key =>
          <div key={key} className="grid content-start gap-1">
            <dt className="text-sm font-semibold">{communityMetrics[key][0]}</dt>
            <dd className="text-3xl font-semibold tabular-nums tracking-tight text-brand sm:text-4xl">{format(totals[key])}</dd>
            <dd className="text-xs leading-relaxed text-muted-foreground">{communityMetrics[key][1]}</dd>
          </div>)}
      </dl>
    </section>
    <section>
      <h2 className="text-xl font-semibold">All testing activity</h2>
      <p className="mb-4 mt-1 text-sm text-muted-foreground">{actionNote} Includes guest and publisher activity on retained public and private builds.</p>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(Object.keys(impactMetrics) as (keyof typeof impactMetrics)[]).map(key =>
          <div key={key} className="glass-panel flex min-w-0 flex-col gap-2 p-4 sm:p-5">
            <dt className="text-sm font-semibold">{impactMetrics[key][0]}</dt>
            <dd className="text-3xl font-semibold tabular-nums tracking-tight text-brand sm:text-4xl">{format(totals[key])}</dd>
            <dd className="text-xs leading-relaxed text-muted-foreground">{impactMetrics[key][1]}</dd>
          </div>)}
      </dl>
    </section>
    <Cohort totals={totals} />
    <Acquisition traffic={traffic} />
  </main>;
}
