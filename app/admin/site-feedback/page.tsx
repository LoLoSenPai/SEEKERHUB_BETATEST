import Link from "next/link";
import { format } from "date-fns";
import { ThemeToggle } from "@/src/components/theme/theme-toggle";
import { Button, buttonVariants } from "@/src/components/ui/button";
import { canReply } from "@/src/features/site-feedback/contact";
import { categories, categoryLabels } from "@/src/features/site-feedback/feedback";
import { ModerationForm } from "@/src/features/site-feedback/moderation-form";
import { prisma } from "@/src/lib/db";
import { requireAdminSession } from "@/src/lib/session";

export const metadata = { title: "Website feedback | SeekerHub Admin", robots: { index: false } };
const pageSize = 12;
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function SiteFeedbackAdminPage({ searchParams }: Props) {
  await requireAdminSession();
  const params = await searchParams;
  const status = params.status === "resolved" || params.status === "all" ? params.status : "open";
  const category = categories.find(value => value === params.category);
  const page = typeof params.page === "string" && /^[1-9]\d{0,5}$/.test(params.page) ? Number(params.page) : 1;
  const items = await prisma.siteFeedback.findMany({
    where: {
      ...(category && { category }),
      ...(status !== "all" && { resolvedAt: status === "open" ? null : { not: null } }),
    },
    select: { id: true, category: true, message: true, createdAt: true, resolvedAt: true, mayContact: true, userId: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * pageSize, take: pageSize + 1,
  });
  const visible = items.slice(0, pageSize);
  const ids = visible.flatMap(item => item.mayContact && item.userId ? [item.userId] : []);
  const users = ids.length ? await prisma.user.findMany({
    where: { id: { in: ids }, emailVerified: true, isAnonymous: false },
    select: { id: true, email: true, emailVerified: true, isAnonymous: true },
  }) : [];
  const href = (target: number) => {
    const query = new URLSearchParams({ status, page: String(target) });
    if (category) query.set("category", category);
    return `/admin/site-feedback?${query}`;
  };

  return <main className="page-shell max-w-4xl [overflow-wrap:anywhere]">
    <header className="flex items-center justify-between gap-3">
      <Link href="/admin" className="text-sm font-bold text-brand underline underline-offset-4">Back to admin</Link>
      <ThemeToggle />
    </header>
    <h1 className="mt-5 text-3xl font-extrabold tracking-tight sm:text-5xl">Website feedback</h1>
    <form method="get" className="my-6 flex flex-wrap items-end gap-3">
      <label className="grid grow gap-1 text-sm font-bold">Status
        <select key={status} name="status" defaultValue={status} className="h-11 rounded-xl border border-input bg-card px-3 font-normal">
          <option value="open">Open</option><option value="resolved">Resolved</option><option value="all">All</option>
        </select>
      </label>
      <label className="grid grow gap-1 text-sm font-bold">Category
        <select key={category ?? "all"} name="category" defaultValue={category ?? ""} className="h-11 rounded-xl border border-input bg-card px-3 font-normal">
          <option value="">All</option>
          {categories.map(value => <option key={value} value={value}>{categoryLabels[value]}</option>)}
        </select>
      </label>
      <Button variant="secondary" type="submit" className="grow sm:grow-0">Apply filters</Button>
    </form>
    <section aria-label="Feedback messages" className="space-y-4">
      {!visible.length && <p role="status" className="py-8 text-center text-muted-foreground">No feedback on this page.</p>}
      {visible.map(item => {
        const user = item.mayContact && users.find(account => account.id === item.userId);
        const category = categories.find(value => value === item.category) ?? "OTHER";
        const resolved = Boolean(item.resolvedAt);
        return <article key={item.id} id={item.id} className="rounded-2xl border border-border bg-card p-4 sm:p-5">
          <header className="flex flex-wrap items-center gap-3 text-sm">
            <h2 className="rounded-lg bg-brand-soft px-2 py-1 font-bold text-brand">{categoryLabels[category]}</h2>
            <span className="font-semibold">{resolved ? "Resolved" : "Open"}</span>
            <time className="text-muted-foreground sm:ml-auto" dateTime={item.createdAt.toISOString()}>{format(item.createdAt, "PPP p")}</time>
          </header>
          <p dir="auto" className="my-4 whitespace-pre-wrap leading-6">{item.message}</p>
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            {user && canReply(user)
              ? <a href={`mailto:${encodeURIComponent(user.email).replace("%40", "@")}?subject=SeekerHub%20website%20feedback`}
                className={buttonVariants({ variant: "outline" })}>Reply by email</a>
              : <span className="text-sm text-muted-foreground">No email reply</span>}
            <ModerationForm id={item.id} resolved={resolved} />
          </footer>
        </article>;
      })}
    </section>
    {(page > 1 || items.length > pageSize) && <nav aria-label="Pagination" className="mt-6 flex flex-wrap items-center justify-center gap-3 text-sm">
      {page > 1 && <Link prefetch={false} href={href(page - 1)} className={buttonVariants({ variant: "outline" })}>Previous</Link>}
      <span aria-current="page">Page {page}</span>
      {items.length > pageSize && page < 999999 && <Link prefetch={false} href={href(page + 1)} className={buttonVariants({ variant: "outline" })}>Next</Link>}
    </nav>}
  </main>;
}
