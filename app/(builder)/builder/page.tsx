import Link from "next/link";
import { ArrowUpRight, Plus, Upload, Link2, MessageSquare } from "lucide-react";
import { LinkProgress } from "@/src/components/layout/link-progress";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { buttonVariants } from "@/src/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/src/components/ui/card";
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
  const [{ projects, stats }, summaries, media] = await Promise.all([
    dashboard, betaSummaries(session.user.id),
    dashboard.then(({ projects }) => getLibraryIcons(projects.map(({ id }) => ({ projectId: id })))),
  ]);
  const capacity = uploadCapacity(session.builderProfile);
  const atProjectQuota = stats.retainedProjectCount >= session.builderProfile.maxProjects;
  return <DashboardFrame kind="builder" currentPath="/builder" title="My apps"
    subtitle=""
    identityLabel={session.user.email} identityName={session.user.name}>
    <div className="space-y-7">
      {projects.length > 0 && <section aria-label="Activity" className="grid grid-cols-3 divide-x divide-border border-y border-border py-5 tabular-nums sm:py-7">
        {[
          { label: "Testers", value: stats.uniqueTesters, note: "Unique across invites, betas and retests" },
          { label: "APK requests", value: stats.downloads, note: "Download links issued, not installs" },
          { label: "Feedback", value: stats.feedback, note: "Reports received" },
        ].map(({ label, value, note }) => <div key={label} className="px-3 sm:px-7">
          <h2 className="text-xs font-semibold sm:text-sm">{label}</h2>
          <div className="mt-1 text-3xl font-extrabold tracking-tighter sm:text-4xl">{value}</div>
          <p className="mt-2 hidden text-xs text-muted-foreground sm:block">{note}</p>
        </div>)}
      </section>}
      <section aria-labelledby="projects-heading">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 id="projects-heading" className="text-lg font-bold">Projects <span className="ml-1 text-sm font-medium text-muted-foreground">{stats.retainedProjectCount} / {session.builderProfile.maxProjects}</span></h2>
          {projects.length > 0 && <Link href={atProjectQuota ? "/builder/trash" : "/builder/apps/new"} className={buttonVariants({ variant: atProjectQuota ? "outline" : "primary", size:"sm" })}>{atProjectQuota ? "Review quota" : <><Plus className="size-4" aria-hidden="true" />New app</>}<LinkProgress label={atProjectQuota ? "quota" : "new app"} /></Link>}
        </div>
        {projects.length ? <div className="grid gap-4 xl:grid-cols-2">{projects.map(project => {
          const base = `/builder/apps/${project.slug}`;
          const progress = summaries.get(project.id);
          const action = nextStep(progress);
          const latest = project.releases.find(release => release.status === "PUBLISHED");
          const draft = project.releases.find(release => release.status === "DRAFT");
          const sharing = releaseSharing(latest, project.inviteLinks);
          const feedback = project.releases.reduce((count, item) => count + item._count.feedbackReports, 0);
          return <article key={project.id} className="flex min-w-0 flex-col gap-5 rounded-2xl border border-border bg-card p-5 transition hover:border-brand/40">
            <Link href={base} className="group flex min-w-0 items-center gap-4 has-[.link-progress]:[&>svg]:hidden">
              <AppIcon media={media.get(project.id) ?? []} name={project.name} />
              <div className="min-w-0 flex-1">
                <h3 className="break-words text-lg font-bold group-hover:text-brand">{project.name}</h3>
                <p className="mt-1 truncate text-sm text-muted-foreground">{latest ? `v${latest.versionName} · ${latest._count.downloadEvents} APK ${latest._count.downloadEvents === 1 ? "request" : "requests"}` : draft ? "Draft ready to review" : "No published builds"}</p>
              </div>
              <ArrowUpRight className="size-5 shrink-0 text-muted-foreground group-hover:text-brand" aria-hidden="true" /><LinkProgress label={project.name} />
            </Link>
            {action && <Link className={`inline-flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm font-bold ${progress?.critical ? "bg-danger/10 text-danger" : "bg-brand-soft text-brand"}`}
              href={`/builder/feedback?app=${encodeURIComponent(project.slug)}`}>
              {action}<ArrowUpRight size={16} aria-hidden="true" /><LinkProgress label="feedback" />
            </Link>}
            <div className="flex flex-wrap items-center gap-3 text-sm">
              {latest && <Link href={`${base}/releases/${latest.id}`} className="inline-flex min-h-9 items-center gap-2 font-semibold text-brand hover:underline">Manage build<LinkProgress label="build" /></Link>}
              <Link href={`/builder/feedback?app=${encodeURIComponent(project.slug)}`} className="inline-flex items-center gap-1.5 font-semibold hover:underline"><MessageSquare className="size-4" />Feedback ({feedback})<LinkProgress label="feedback" /></Link>
            </div>
            <div className="mt-auto space-y-3 border-t border-border pt-4">
              {latest?.betaListing && <PublisherSummary listing={latest.betaListing} taken={latest._count.enrollments}
                suspendedAt={project.betaSuspendedAt} href={`${base}/releases/${latest.id}`} />}
              {sharing.kind === "invite" && <p className="break-words text-xs font-medium text-muted-foreground">{sharing.label} · {sharing.scope}{sharing.remaining !== null ? ` · ${sharing.remaining} places left` : ""}</p>}
              {sharing.kind === "direct" && <p className="text-xs text-muted-foreground">Direct link · Eligible accounts only</p>}
              <div className="flex flex-wrap items-center justify-between gap-2">
                {"url" in sharing && sharing.url && <ShareControls key={sharing.url} url={sharing.url} direct={sharing.kind === "direct"} />}
                {latest && sharing.kind === "needs-link" && <Link href={`${base}/invites?releaseId=${latest.id}`} className={buttonVariants({variant:"outline", size:"sm"})}>Create invite link<LinkProgress label="invite" /></Link>}
                <Link href={draft ? `${base}/releases/${draft.id}` : `${base}/releases/new`} className={buttonVariants({ size: "sm" })}>
                  <Upload className="size-4" />{draft ? "Resume draft" : latest ? "Upload build" : "Upload APK"}<LinkProgress label="build" />
                </Link>
              </div>
            </div>
          </article>;
        })}</div> : <EmptyState title={atProjectQuota ? "No active projects" : "Start your first beta"} description={atProjectQuota ? "A project in trash still uses a place until it is purged. Restore it or review your quota." : "Create your app profile, upload a signed APK, then choose who can join."} action={<Link href={atProjectQuota ? "/builder/trash" : "/builder/apps/new"} className={buttonVariants()}>{atProjectQuota ? "Review trash" : "Create first project"}<LinkProgress label={atProjectQuota ? "trash" : "new app"} /></Link>} />}
      </section>
      {!projects.length ? <div className="grid gap-5 sm:grid-cols-3">{[{ icon: Upload, title: "1. Upload your APK", text: "We read the version and check the file." }, { icon: Link2, title: "2. Share a build", text: "Send an invite, share a link or submit to Explore." }, { icon: MessageSquare, title: "3. Learn and iterate", text: "Read feedback and publish the next build." }].map(({ icon: Icon, title, text }) => <div key={title} className="p-2"><Icon className="mb-3 size-5 text-brand" aria-hidden="true" /><h3 className="text-sm font-semibold">{title}</h3><p className="mt-1 text-sm text-muted-foreground">{text}</p></div>)}</div> : null}
      <details className="rounded-2xl border border-border bg-card p-5">
        <summary className="cursor-pointer text-sm font-semibold">Detailed activity & counting</summary>
        <div className="mt-5 grid gap-4 md:grid-cols-3">
          <StatCard label="Invite claims" value={stats.claims} hint={`${stats.pendingClaims} waiting / ${stats.grantedPlaces} granted / ${stats.revokedClaims} revoked`} />
          <StatCard label="Invite places used" value={stats.occupiedPlaces} hint="Revoked places are not released" />
          <StatCard label="Account viewers" value={stats.viewers.accounts} hint="Email or wallet accounts" />
          <StatCard label="Guest viewers" value={stats.viewers.guests} hint="Browser identities, not people" />
          <StatCard label="Unique downloaders" value={stats.uniqueDownloaders} hint={`${stats.downloaders.accounts} accounts; ${stats.downloaders.guests} guests`} />
          <StatCard label="Releases" value={stats.releaseCount} hint="Includes drafts, excludes trash" />
        </div><p className="mt-4 text-xs leading-6 text-muted-foreground">Testers count once across all apps and versions, whether they have a non-revoked invite grant, joined a beta or accepted a personal retest. Beta and retest enrollments do not use invite places. Recovered guest activity counts with the linked account. Guests are browser identities, not phones or people. Download links count requests, not completed installs. Activity from trash is included; events without an account are excluded from unique counts.</p>
      </details>
      <Card><CardHeader><CardTitle>Storage & limits</CardTitle></CardHeader>
        <CardContent className="mt-3 grid gap-3 sm:grid-cols-3">
          <p>{stats.retainedReleaseCount} / {session.builderProfile.maxStoredReleases} retained releases</p>
          <p>{formatBytes(session.builderProfile.maxApkBytes)} per APK</p>
          <p>{formatBytes(session.builderProfile.usedStorageBytes + session.builderProfile.reservedStorageBytes)} / {formatBytes(session.builderProfile.maxStorageBytes)} storage</p>
          <p className="text-sm sm:col-span-3"><strong>Space for a {formatBytes(capacity.effectiveBytes)} APK now.</strong> Checking a build needs two copies until cleanup. Images, pending uploads and trash count towards storage.</p>
        </CardContent>
      </Card>
    </div>
  </DashboardFrame>;
}
