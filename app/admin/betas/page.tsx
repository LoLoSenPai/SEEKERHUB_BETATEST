import Link from "next/link";
import { notFound } from "next/navigation";
import { ThemeToggle } from "@/src/components/theme/theme-toggle";
import { buttonVariants } from "@/src/components/ui/button";
import { PendingSubmitButton } from "@/src/components/ui/pending-submit-button";
import { restoreAfterPurgeAction } from "@/src/features/admin/actions";
import { AdminReviewCard } from "@/src/features/betas/admin-review-card";
import { getReviewPage, reviewViews } from "@/src/features/betas/admin-queries";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { requireAdminSession } from "@/src/lib/session";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function BetaReviewPage({ searchParams }: Props) {
  await requireAdminSession();
  if (!openBetasEnabled()) notFound();
  const { view, page, hasNext, items, holds } = await getReviewPage(await searchParams);
  const href = (target: number) => `/admin/betas?view=${view}&page=${target}`;

  return <main className="page-shell">
    <header className="flex items-center justify-between gap-3">
      <div>
        <Link href="/admin" className="text-sm font-bold text-brand hover:underline">Back to admin</Link>
        <h1 className="mt-1 text-3xl font-bold sm:text-4xl">Beta review</h1>
      </div>
      <ThemeToggle />
    </header>
    <nav aria-label="Review queues" className="flex flex-wrap gap-2 border-b border-border pb-4">
      {Object.entries(reviewViews).map(([key, label]) => <Link key={key} href={`/admin/betas?view=${key}`}
        prefetch={false} aria-current={key === view ? "page" : undefined}
        className={buttonVariants({ variant: key === view ? "primary" : "outline", size: "sm",
          className: key === view ? "bg-brand text-card" : undefined })}>
        {key === "rejected" && label === "Rejected" ? "Rejected & changes requested" : label}
      </Link>)}
    </nav>
    {items.map(item => <AdminReviewCard key={item.report?.id ?? item.listing.id} {...item} />)}
    {holds.map(project => <article key={project.id} className="grid gap-3 rounded-2xl border border-border bg-surface p-6 [overflow-wrap:anywhere]">
      <h2 className="text-xl font-bold">{project.name}</h2>
      <p>{project.androidPackageName} · Suspended {project.betaSuspendedAt?.toISOString()}</p>
      <p>The reported build was purged. Restoring this project enables private and unlisted releases. Public builds still require review.</p>
      <form action={restoreAfterPurgeAction} className="grid gap-3">
        <input type="hidden" name="projectId" value={project.id} />
        <input type="hidden" name="suspendedAt" value={project.betaSuspendedAt?.toISOString()} />
        <label className="grid gap-1">Reason for restoration
          <textarea className="rounded-xl border border-input bg-card p-3" name="note" minLength={5} maxLength={500} required />
        </label>
        <PendingSubmitButton variant="outline" idleLabel="Restore project" pendingLabel="Restoring..." />
      </form>
    </article>)}
    {!items.length && !holds.length && <p className="rounded-2xl border border-border bg-surface p-6 text-muted-foreground">
      {page > 1 ? "No more entries on this page." : "This queue is empty."}
    </p>}
    <nav aria-label="Review pages" className="flex items-center justify-center gap-4 text-sm">
      {page > 1 && <Link prefetch={false} href={href(page - 1)} className="font-bold text-brand hover:underline">Previous</Link>}
      Page {page}
      {hasNext && <Link prefetch={false} href={href(page + 1)} className="font-bold text-brand hover:underline">Next</Link>}
    </nav>
  </main>;
}
