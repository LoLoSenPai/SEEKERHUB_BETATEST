import Link from "next/link";
import { ArrowUpRight, Plus, Upload, MessageSquare, Store, ChartNoAxesColumn, HardDrive, ChevronDown, Trash2 } from "lucide-react";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { getLiveLinks } from "@/src/features/store-feedback/catalog";
import { StoreActivity } from "@/src/features/store-feedback/live-links";
import { CopyPermanentLink } from "@/src/features/store-feedback/live-visibility";
import { InboxRefresh } from "@/src/features/store-feedback/inbox-refresh";
import { ListingIcon } from "@/src/features/store-feedback/listing-media";
import { storeLabel, storeSummaries } from "@/src/features/store-feedback/summaries";
import { LinkProgress } from "@/src/components/layout/link-progress";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { buttonVariants } from "@/src/components/ui/button";
import { EmptyState } from "@/src/components/ui/empty-state";
import { StatCard } from "@/src/components/ui/stat-card";
import { releaseSharing } from "@/src/features/invites/share";
import { ShareControls } from "@/src/features/invites/share-controls";
import { PublisherSummary } from "@/src/features/betas/publisher-listing";
import { getBuilderDashboard } from "@/src/features/projects/queries";
import { betaSummaries, nextStep } from "@/src/features/projects/beta-progress";
import { uploadCapacity } from "@/src/lib/upload-capacity";
import { getLibraryIcons } from "@/src/features/project-media/queries";
import { AppIcon } from "@/src/features/project-media/app-media";
import { requireBuilderSession } from "@/src/lib/session";
import { formatBytes } from "@/src/lib/utils";

export default async function BuilderDashboardPage() {
  const session = await requireBuilderSession();
  const dashboard = getBuilderDashboard(session.user.id);
  const [{ projects, stats }, summaries, media, store, links] = await Promise.all([
    dashboard, betaSummaries(session.user.id),
    dashboard.then(({ projects }) => getLibraryIcons(projects.map(({ id }) => ({ projectId: id })))),
    storeSummaries(session.user.id),
    getLiveLinks({ sessionId: session.session?.id, publisher: true }),
  ]);
  const byProject = new Map(links.map(link => [link.projectId, link]));
  const orderedProjects = projects.toSorted((a, b) => {
    const left = byProject.get(a.id);
    const right = byProject.get(b.id);
    return (right?.needsReply ?? 0) - (left?.needsReply ?? 0)
      || (summaries.get(b.id)?.critical ?? 0) - (summaries.get(a.id)?.critical ?? 0)
      || (right?.unread ?? 0) - (left?.unread ?? 0);
  });
  const capacity = uploadCapacity(session.builderProfile);
  const atProjectQuota = stats.retainedProjectCount >= session.builderProfile.maxProjects;
  const trashed = Math.max(0, stats.retainedProjectCount - projects.length);
  const canImport = isStoreImportEnabled();
  const used = session.builderProfile.usedStorageBytes + session.builderProfile.reservedStorageBytes;
  const limit = session.builderProfile.maxStorageBytes;
  return <DashboardFrame kind="builder" currentPath="/builder" title="My apps"
    subtitle=""
    identityLabel={session.user.email} identityName={session.user.name}>
    {links.some(link => link.stale) && <InboxRefresh publisher />}
    <div className="space-y-7">
      <section aria-labelledby="projects-heading">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="projects-heading" className="text-lg font-bold">Projects</h2>
            <div className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground tabular-nums">
              <strong className="text-foreground">{stats.retainedProjectCount} / {session.builderProfile.maxProjects} slots used</strong>
              <span>{projects.length} active</span>
              <Link href="/builder/trash" className="inline-flex min-h-10 items-center gap-1.5 font-semibold text-brand hover:underline">
                <Trash2 size={15} aria-hidden />{trashed} in trash<LinkProgress label="trash" />
              </Link>
            </div>
            {atProjectQuota && <p className="text-sm font-medium">Project limit reached.{trashed > 0 && " Apps in trash still use a slot."}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {canImport && (projects.length > 0 || atProjectQuota) && <Link href="/builder/import" className={buttonVariants({ variant: "outline", size: "sm" })}>
              <Store size={16} />Import from Store<LinkProgress label="Store import" />
            </Link>}
            {projects.length > 0 && !atProjectQuota && <Link href="/builder/apps/new" className={buttonVariants({ size: "sm" })}>
              <Plus className="size-4" aria-hidden />New app<LinkProgress label="new app" />
            </Link>}
          </div>
        </div>
        {projects.length ? <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">{orderedProjects.map(project => {
          const base = `/builder/apps/${project.slug}`;
          const progress = summaries.get(project.id);
          const link = store.get(project.id);
          const activity = byProject.get(project.id);
          const storeOnly = link && !project.releases.length;
          const publicStore = storeOnly && link.status === "ACTIVE" && link.isPublic && !link.stale
            && activity?.visibility === "PUBLIC" && !activity.stale && activity.liveId === link.liveId;
          const icon = media.get(project.id) ?? [];
          const action = nextStep(progress);
          const latest = project.releases.find(release => release.status === "PUBLISHED");
          const draft = project.releases.find(release => release.status === "DRAFT");
          const sharing = releaseSharing(latest, project.inviteLinks);
          const feedback = project.releases.reduce((count, item) => count + item._count.feedbackReports, 0);
          return <article key={project.id} className={`flex min-w-0 flex-col rounded-xl border bg-card px-4 transition-colors focus-within:border-brand/70 hover:border-brand/60 sm:px-5 ${activity?.needsReply ? "border-brand/60 bg-linear-to-br from-brand-soft to-card" : "border-border"}`}>
            <Link href={base} className="group flex min-w-0 items-center gap-3 py-4 has-[.link-progress]:[&>svg]:hidden">
              {activity && !icon.length ? <ListingIcon src={activity.icon} name={activity.name} /> :
                <AppIcon media={icon} name={project.name} className="size-14" />}
              <div className="min-w-0 flex-1">
                <h3 className="break-words text-lg font-bold group-hover:text-brand">{project.name}</h3>
                {!storeOnly && <p className="mt-1 truncate text-sm text-muted-foreground">
                  {latest ? <>{link && "Beta "}{/^\d/.test(latest.versionName) ? "v" : ""}{latest.versionName}</>
                    : draft ? "Draft ready to review" : "No published builds"}
                </p>}
                {link && !activity && <p className="mt-1 break-words text-sm text-brand">Store · {storeLabel(link)}</p>}
                {storeOnly && activity && <p className="mt-1 text-sm font-semibold text-brand">
                  {activity.visibility === "PRIVATE" ? "Invitations & visibility" : "Link & visibility"}
                </p>}
              </div>
              <ArrowUpRight className="size-5 shrink-0 text-muted-foreground group-hover:text-brand" aria-hidden="true" /><LinkProgress label={project.name} />
            </Link>
            {activity && <StoreActivity link={activity} publisher compact />}
            {(latest || feedback > 0) && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-1.5 text-sm">
              <Link href={`/builder/feedback?app=${encodeURIComponent(project.slug)}`} className="inline-flex min-h-10 items-center gap-3 font-semibold hover:text-brand">
                <MessageSquare className="size-4 shrink-0 text-brand" />
                <span>{link ? "Beta feedback" : "Feedback"} ({feedback})
                  {action && <span className={`block text-xs ${progress?.critical ? "text-danger" : "text-brand"}`}>{action}</span>}
                </span><LinkProgress label="feedback" />
              </Link>
              {latest && <Link href={`${base}/releases/${latest.id}`} className="inline-flex min-h-10 items-center gap-2 font-semibold text-brand hover:underline">Manage build<LinkProgress label="build" /></Link>}
            </div>}
            {publicStore && <div className="mt-auto flex min-w-0 flex-wrap gap-2 pb-4 empty:hidden">
              <CopyPermanentLink liveId={link.liveId} />
            </div>}
            {!storeOnly && <div className="mt-auto space-y-2 pb-4">
              {latest?.betaListing && <PublisherSummary listing={latest.betaListing} taken={latest._count.enrollments}
                suspendedAt={project.betaSuspendedAt} />}
              {sharing.kind === "invite" && <p className="break-words text-xs font-medium">{sharing.label} · {sharing.scope}{sharing.remaining !== null ? ` · ${sharing.remaining} places left` : ""}</p>}
              <div className="flex flex-wrap items-center gap-2 empty:hidden [&_button[aria-label^=Copy]]:border-brand/50 [&_button[aria-label^=Copy]]:text-brand">
                {"url" in sharing && sharing.url && <ShareControls key={sharing.url} url={sharing.url} direct={sharing.kind === "direct"} />}
                {latest && sharing.kind === "needs-link" && <Link href={`${base}/invites?releaseId=${latest.id}`} className={buttonVariants({variant:"outline", size:"sm"})}>Create invite link<LinkProgress label="invite" /></Link>}
                {(draft || !latest) && <Link href={draft ? `${base}/releases/${draft.id}` : `${base}/releases/new`} className={buttonVariants({ size: "sm", variant: latest ? "outline" : "primary" })}>
                  <Upload className="size-4" />{draft ? "Resume draft" : "Upload APK"}<LinkProgress label="build" />
                </Link>}
              </div>
            </div>}
          </article>;
        })}</div> : atProjectQuota ? <EmptyState title="No active projects" scene="package"
          description="Open trash above to restore an app or free up a place." />
          : <div className={canImport ? "grid gap-4 md:grid-cols-2" : ""}>
            <div className="rounded-xl border border-border bg-card p-6">
              <Upload className="mb-5 text-brand" aria-hidden />
              <h3 className="text-xl font-bold">Start your first beta</h3>
              <p className="mb-5 mt-2 text-sm text-muted-foreground">Upload a signed APK and choose who can test it.</p>
              <Link href="/builder/apps/new" className={buttonVariants()}>Create first project<LinkProgress label="new app" /></Link>
            </div>
            {canImport && <div className="rounded-xl border border-border bg-gradient-to-br from-brand-soft to-card p-6">
              <Store className="mb-5 text-brand" aria-hidden />
              <h3 className="text-xl font-bold">Already on the Solana dApp Store?</h3>
              <p className="mb-5 mt-2 text-sm text-muted-foreground">Collect feedback on the live version. No APK upload needed.</p>
              <Link href="/builder/import" className={buttonVariants({ variant: "outline" })}>Import from Store<LinkProgress label="Store import" /></Link>
            </div>}
          </div>}
      </section>
      <div className="divide-y divide-border border-y border-border">
      {stats.releaseCount > 0 && <details className="group">
        <summary className="flex cursor-pointer items-center gap-3 py-4 text-sm font-semibold">
          <ChartNoAxesColumn size={17} className="text-muted-foreground" />Beta activity
          <span className="ml-auto hidden text-xs font-medium text-muted-foreground sm:inline">
            {stats.uniqueTesters} {stats.uniqueTesters === 1 ? "tester" : "testers"} · {stats.downloads} APK {stats.downloads === 1 ? "request" : "requests"}
          </span>
          <ChevronDown size={16} className="ml-auto group-open:rotate-180 sm:ml-0" />
        </summary>
        <div className="mt-5 grid gap-4 md:grid-cols-3">
          <StatCard label="Beta testers" value={stats.uniqueTesters} hint="Across all builds" />
          <StatCard label="APK requests" value={stats.downloads} hint="Download links issued, not installs" />
          <StatCard label="Beta feedback" value={stats.feedback} hint="Reports received" />
          <StatCard label="Invite claims" value={stats.claims} hint={`${stats.pendingClaims} waiting / ${stats.grantedPlaces} granted / ${stats.revokedClaims} revoked`} />
          <StatCard label="Invite places used" value={stats.occupiedPlaces} hint="Revoked places are not released" />
          <StatCard label="Account viewers" value={stats.viewers.accounts} hint="Email or wallet accounts" />
          <StatCard label="Guest viewers" value={stats.viewers.guests} hint="Browser identities, not people" />
          <StatCard label="Unique downloaders" value={stats.uniqueDownloaders} hint={`${stats.downloaders.accounts} accounts; ${stats.downloaders.guests} guests`} />
          <StatCard label="Releases" value={stats.releaseCount} hint="Includes drafts, excludes trash" />
        </div><p className="mt-4 text-xs leading-6 text-muted-foreground">Testers count once across all apps and versions, whether they have a non-revoked invite grant, joined a beta or accepted a personal retest. Beta and retest enrollments do not use invite places. Recovered guest activity counts with the linked account. Guests are browser identities, not phones or people. Download links count requests, not completed installs. Activity from trash is included; events without an account are excluded from unique counts.</p>
      </details>}
      <details className="group">
        <summary className="flex cursor-pointer items-center gap-3 py-4 text-sm font-semibold">
          <HardDrive size={17} className="text-muted-foreground" />Storage &amp; limits
          <span className="ml-auto text-xs font-medium text-muted-foreground">{formatBytes(used)} / {formatBytes(limit)}</span>
          <ChevronDown size={16} className="group-open:rotate-180" />
        </summary>
        <div className="grid gap-3 pb-5 text-sm sm:grid-cols-2">
          <p>{stats.retainedReleaseCount} / {session.builderProfile.maxStoredReleases} retained releases</p>
          <p>{formatBytes(session.builderProfile.maxApkBytes)} per APK</p>
          <p className="sm:col-span-2"><strong>Space for a {formatBytes(capacity.effectiveBytes)} APK now.</strong> Checking a build needs two copies until cleanup. Images, pending uploads and trash count towards storage.</p>
        </div>
      </details>
      </div>
    </div>
  </DashboardFrame>;
}
