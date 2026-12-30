import Link from "next/link";
import { format } from "date-fns";
import { ThemeToggle } from "@/src/components/theme/theme-toggle";
import { Button, buttonVariants } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { PendingSubmitButton } from "@/src/components/ui/pending-submit-button";
import {
  purgeStorageTaskAction,
  setBuilderStatusAction,
  updateBuilderQuotaAction,
} from "@/src/features/admin/actions";
import { countPendingBetas } from "@/src/features/betas/admin-queries";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { prisma } from "@/src/lib/db";
import { getServerEnv } from "@/src/lib/env";
import { requireAdminSession } from "@/src/lib/session";
import { formatBytes } from "@/src/lib/utils";
import { AdminDetails } from "./admin-details";

type Props = { searchParams?: Promise<Record<string, string | string[] | undefined>> };
const views = { builders: "Builders", queue: "Deletion queue", audit: "Audit trail" };
const pageSize = 12;
const searchLimit = 120;

export default async function AdminPage({ searchParams }: Props = {}) {
  const admin = await requireAdminSession();
  const params = (await searchParams) ?? {};
  const view = params.view === "queue" || params.view === "audit" ? params.view : "builders";
  const page = typeof params.page === "string" && /^[1-9]\d{0,5}$/.test(params.page) ? Number(params.page) : 1;
  const query = view === "builders" && typeof params.q === "string" ? params.q.trim().slice(0, searchLimit) : "";
  // PostgreSQL ILIKE treats these characters as pattern syntax, even in email addresses.
  const match = { contains: query.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const };
  const pagination = { skip: (page - 1) * pageSize, take: pageSize + 1 };
  const [builders, tasks, audit, pending] = await Promise.all([
    view === "builders" ? prisma.builderProfile.findMany({
      ...pagination,
      where: query ? { user: { OR: [{ name: match }, { email: match }] } } : {},
      include: { user: { select: { name: true, email: true, _count: { select: { ownedProjects: true } } } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }) : [],
    view === "queue" ? prisma.storageDeletionTask.findMany({
      ...pagination,
      where: { status: { not: "COMPLETED" } },
      select: { id: true, resourceType: true, storageKey: true, status: true, scheduledFor: true },
      orderBy: [{ scheduledFor: "asc" }, { id: "asc" }],
    }) : [],
    view === "audit" ? prisma.auditLog.findMany({
      ...pagination,
      select: { id: true, createdAt: true, action: true, actor: { select: { email: true } }, targetType: true, targetId: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }) : [],
    openBetasEnabled() ? countPendingBetas() : null,
  ]);

  const length = builders.length + tasks.length + audit.length;
  const href = (target: number) => {
    const search = new URLSearchParams({ view, page: String(target) });
    if (query) search.set("q", query);
    return `/admin?${search}`;
  };

  return (
    <main className="page-shell max-w-5xl [overflow-wrap:anywhere]">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/builder" className="text-sm font-bold text-brand hover:underline">Builder workspace</Link>
          <h1 className="mt-1 text-3xl font-bold">Administration</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/admin/impact" prefetch={false} className="rounded-xl px-3 py-3 text-sm font-bold text-brand hover:underline">Community impact</Link>
          <Link href="/admin/site-feedback" prefetch={false} className="rounded-xl px-3 py-3 text-sm font-bold text-brand hover:underline">Site feedback</Link>
          {isStoreImportEnabled() && (
            <Link href="/admin/store-imports" prefetch={false} className="rounded-xl px-3 py-3 text-sm font-bold text-brand hover:underline">Store imports</Link>
          )}
          {pending !== null && (
            <Link href="/admin/betas" prefetch={false} className="rounded-xl bg-brand-soft px-3 py-3 text-sm font-bold text-brand hover:underline">
              Beta review ({pending} pending)
            </Link>
          )}
          <ThemeToggle />
        </div>
      </header>
      {!getServerEnv().MODERATION_EMAIL && (
        <p role="status" className="rounded-xl border border-border p-3 text-sm">
          Moderator email alerts are not configured. Set MODERATION_EMAIL and check the moderation queues here.
        </p>
      )}

      <nav aria-label="Administration" className="flex flex-wrap gap-1 border-b border-border text-sm font-semibold">
        {Object.entries(views).map(([key, label]) => (
          <Link key={key} href={key === "builders" ? "/admin" : `/admin?view=${key}`} prefetch={false}
            aria-current={key === view ? "page" : undefined}
            className="border-b-2 border-transparent px-2 py-3 text-muted-foreground hover:text-foreground aria-[current=page]:border-brand aria-[current=page]:text-brand sm:px-4">
            {label}
          </Link>
        ))}
      </nav>

      <section aria-label={views[view]} className="flex min-w-0 flex-col gap-3">
        {view === "builders" && (
          <form action="/admin" method="get" role="search" className="flex flex-wrap items-center gap-2">
            <Input key={query} type="search" name="q" maxLength={searchLimit} defaultValue={query}
              placeholder="Name or email" aria-label="Find a builder by name or email" className="min-w-0 flex-[1_1_10rem]" />
            <Button type="submit">Search</Button>
            {query && <Link href="/admin" prefetch={false} className="p-2 text-sm font-semibold text-brand hover:underline">Clear</Link>}
          </form>
        )}

        {!length && (
          <p className="rounded-2xl border border-border bg-surface p-5 text-sm text-muted-foreground">
            {page > 1 ? <Link href={href(1)} prefetch={false} className="font-bold text-brand hover:underline">No more entries. Return to page 1</Link>
              : view === "queue" ? "Deletion queue is empty." : view === "audit" ? "No audit events yet."
              : query ? "No matching builders. Try a different name or email." : "No builders yet."}
          </p>
        )}

        {builders.slice(0, pageSize).map((profile) => {
          const active = profile.status === "ACTIVE";
          const user = profile.user;
          return (
            <AdminDetails
              key={profile.id}
              summary={
                <span className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-5">
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold">{user.name}</span>
                    <span className="block text-sm text-muted-foreground">{user.email}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-muted-foreground sm:text-sm">
                    <span className={active ? "font-bold text-success" : "font-bold text-danger"}>{active ? "Active" : "Suspended"}</span>
                    <span>{user._count.ownedProjects} / {profile.maxProjects} projects</span>
                    <span>{formatBytes(profile.usedStorageBytes)} / {formatBytes(profile.maxStorageBytes)}</span>
                  </span>
                </span>
              }
            >
              <div className="border-t border-border p-4 sm:p-5">
                <h2 className="text-lg font-bold">Builder quotas</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {formatBytes(profile.usedStorageBytes)} used, {formatBytes(profile.reservedStorageBytes)} reserved.
                  Current limit: {formatBytes(profile.maxStorageBytes)} total, {formatBytes(profile.maxApkBytes)} per APK.
                </p>
                <form action={updateBuilderQuotaAction} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <input type="hidden" name="profileId" value={profile.id} />
                  {[
                    { name: "maxProjects", label: "Projects", max: 100, value: profile.maxProjects },
                    { name: "maxStoredReleases", label: "Stored releases", max: 1000, value: profile.maxStoredReleases },
                    { name: "maxApkMiB", label: "Max APK (MiB)", max: 5120, value: Number(profile.maxApkBytes / 1024n / 1024n) },
                    { name: "maxStorageMiB", label: "Total storage (MiB)", max: 102400, value: Number(profile.maxStorageBytes / 1024n / 1024n) },
                  ].map(field => (
                    <label key={field.name} className="flex min-w-0 flex-col gap-1 text-sm font-medium">
                      {field.label}
                      <Input name={field.name} type="number" min={0} max={field.max} defaultValue={field.value} required className="min-w-0" />
                    </label>
                  ))}
                  <div className="col-span-full flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-start gap-2 text-sm">
                      <input type="checkbox" data-admin-confirmation required autoComplete="off" className="size-5 shrink-0 accent-brand" />
                      <span>Confirm new quotas for <strong>{user.email}</strong></span>
                    </label>
                    <PendingSubmitButton variant="secondary" idleLabel="Save quotas" pendingLabel="Saving..." />
                  </div>
                </form>

                <div className="mt-5 border-t border-border pt-4">
                  <h2 className="text-lg font-bold">Builder access</h2>
                  {active && profile.userId === admin.user.id ? (
                    <p className="mt-1 text-sm text-muted-foreground">You cannot suspend your own account.</p>
                  ) : (
                    <form key={profile.status} action={setBuilderStatusAction} className="mt-2 flex flex-wrap items-center justify-between gap-3">
                      <input type="hidden" name="profileId" value={profile.id} />
                      <input type="hidden" name="status" value={active ? "SUSPENDED" : "ACTIVE"} />
                      <p className="w-full text-sm text-muted-foreground">
                        {active ? "Suspension blocks builder operations without changing tester history." : "Reactivation restores builder access."}
                      </p>
                      <label className="flex items-start gap-2 text-sm">
                        <input type="checkbox" data-admin-confirmation required autoComplete="off" className="size-5 shrink-0 accent-brand" />
                        <span>Confirm {active ? "suspension" : "reactivation"} for <strong>{user.email}</strong></span>
                      </label>
                      <PendingSubmitButton variant={active ? "danger" : "secondary"} idleLabel={active ? "Suspend" : "Reactivate"} pendingLabel="Updating..." />
                    </form>
                  )}
                </div>
              </div>
            </AdminDetails>
          );
        })}

        {tasks.slice(0, pageSize).map(task => (
          <AdminDetails
            key={task.id}
            summary={
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2 font-bold">
                  {task.resourceType}
                  <span className={task.status === "FAILED" ? "text-xs text-danger" : "text-xs text-brand"}>{task.status}</span>
                </span>
                <span className="mt-1 block font-mono text-xs">{task.storageKey}</span>
                <span className="mt-2 block text-sm text-muted-foreground">Scheduled for {format(task.scheduledFor, "PPP p")}</span>
              </span>
            }
          >
            {task.status === "PROCESSING" ? (
              <p className="p-4 text-sm">Deletion in progress.</p>
            ) : (
              <form action={purgeStorageTaskAction} className="flex flex-wrap items-end gap-3 border-t border-border p-4">
                <input type="hidden" name="taskId" value={task.id} />
                <p className="w-full text-sm font-bold text-danger">Immediate purge permanently deletes this object. This cannot be undone.</p>
                <label className="flex min-w-0 flex-[1_1_14rem] flex-col gap-2 text-sm">
                  <span>Type <strong>PURGE</strong> to confirm</span>
                  <Input name="confirmation" pattern="PURGE" data-admin-confirmation required autoComplete="off" className="min-w-0" />
                </label>
                <PendingSubmitButton variant="danger" idleLabel="Purge now" pendingLabel="Purging..." />
              </form>
            )}
          </AdminDetails>
        ))}

        {audit.slice(0, pageSize).map(entry => (
          <article key={entry.id} className="grid grid-cols-1 gap-1 rounded-xl border border-border bg-card p-4 text-sm sm:grid-cols-3 sm:gap-4">
            <time className="text-muted-foreground" dateTime={entry.createdAt.toISOString()}>{format(entry.createdAt, "PPP p")}</time>
            <div>
              <h2 className="font-mono font-semibold">{entry.action}</h2>
              <p>{entry.actor?.email ?? "System"}</p>
            </div>
            <p className="text-muted-foreground">{entry.targetType} {entry.targetId}</p>
          </article>
        ))}

        {(page > 1 || length > pageSize) && (
          <nav aria-label="Pagination" className="flex flex-wrap items-center justify-center gap-3 text-sm">
            {page > 1 && <Link prefetch={false} href={href(page - 1)} className={buttonVariants({ variant: "outline", size: "sm" })}>Previous</Link>}
            <span aria-current="page">Page {page}</span>
            {length > pageSize && page < 999999 && <Link prefetch={false} href={href(page + 1)} className={buttonVariants({ variant: "outline", size: "sm" })}>Next</Link>}
          </nav>
        )}
      </section>
    </main>
  );
}
