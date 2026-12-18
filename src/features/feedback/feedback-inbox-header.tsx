import Link from "next/link";
import { Grid2X2, Link2, Plus } from "lucide-react";
import { buttonVariants } from "@/src/components/ui/button";
import { InviteLinkCopyButton } from "@/src/features/invites/invite-link-copy-button";
import { releaseSharing, shareInviteSelect } from "@/src/features/invites/share";
import { AppIcon } from "@/src/features/project-media/app-media";
import { prisma } from "@/src/lib/db";
import { statusLabels } from "./feedback";
import { InboxPicker } from "./feedback-inbox";
import styles from "./feedback-inbox.module.css";

type ProjectScope = { ownerId: string; deletedAt: null; slug?: string };
type ReleaseScope = { project: ProjectScope; deletedAt: null; id?: string };

async function AppActions({ project }: { project: ProjectScope }) {
  const selected = await prisma.appProject.findFirst({
    where: project,
    select: {
      id: true, slug: true,
      releases: {
        where: { deletedAt: null, status: "PUBLISHED" },
        orderBy: [{ publishedAt: "desc" }, { id: "desc" }], take: 1,
        select: {
          id: true, versionName: true, projectId: true, status: true, deletedAt: true,
          accessPolicy: { select: { testerGroupId: true, requireInviteAcceptance: true, allowPreviousReleases: true } },
        },
      },
      inviteLinks: { where: { revokedAt: null }, orderBy: { createdAt: "desc" }, select: shareInviteSelect },
    },
  });
  if (!selected) return null;
  const latest = selected.releases[0];
  const sharing = releaseSharing(latest, selected.inviteLinks);
  const base = `/builder/apps/${selected.slug}`;
  return <>
    {latest && <Link className={styles.latest} href={`${base}/releases/${latest.id}`}>
      <span className="sr-only">Latest published build: </span>{versionLabel(latest.versionName)}
    </Link>}
    <div className={styles.actions}>
      {sharing.kind === "invite" || sharing.kind === "direct" ? (
        <div className={styles.share}>
          <InviteLinkCopyButton key={latest.id} url={sharing.url}
            label={sharing.kind === "invite" ? "Copy invite link" : "Copy release link"} />
          <span>{sharing.kind === "invite" ? `${sharing.label} · ${sharing.scope}` : "Direct link · Eligible accounts only"}</span>
        </div>
      ) : latest ? (
        <Link href={`${base}/invites?releaseId=${latest.id}`} className={buttonVariants({ variant: "outline" })}>
          <Link2 aria-hidden="true" size={18} />Manage invites
        </Link>
      ) : null}
      <Link href={`${base}/releases/new`} className={buttonVariants()}><Plus aria-hidden="true" />New build</Link>
    </div>
  </>;
}

function versionLabel(name: string) {
  return /^\d/.test(name) ? "v" + name : name;
}

export async function InboxHeader({ app, scope }: { app?: string; scope: ReleaseScope }) {
  const [apps, counts] = await Promise.all([
    prisma.appProject.findMany({
      where: { ownerId: scope.project.ownerId, deletedAt: null },
      select: { id: true, name: true, slug: true }, orderBy: { name: "asc" },
    }),
    prisma.feedbackReport.groupBy({ by: ["status"], where: { release: scope }, _count: true }),
  ]);
  const active = apps.find(item => item.slug === app);
  const media = active ? await (await import("@/src/features/project-media/queries")).getProjectMedia(active.id) : [];
  const totals = new Map(counts.map(row => [row.status, row._count]));
  return <header className={styles.header}>
    <div className={styles.appBar}>
      <div className={styles.app}>
        {active ? <Link href={`/builder/apps/${active.slug}`} aria-label={`Open ${active.name}`}>
          <AppIcon media={media} name={active.name} className={styles.icon} />
        </Link> : <Grid2X2 aria-hidden="true" className={styles.icon} />}
        <InboxPicker app={app} label="Filter by app" title={active?.name ?? (app ? "App unavailable" : "All apps")}>
          {app && !active && <option value={app} disabled>App unavailable</option>}
          <option value="">{app ? "Show all apps" : "All apps"}</option>
          {apps.map(item => <option key={item.slug} value={item.slug}>{item.name}</option>)}
        </InboxPicker>
      </div>
      {active ? <AppActions project={scope.project} /> :
        <Link className={buttonVariants({ variant: "outline", className: "ml-auto" })} href="/builder">Open my apps</Link>}
    </div>
    <div className={styles.heading}>
      <h1><span className="brand-sun" aria-hidden="true" />Tester feedback</h1>
      <ul aria-label="Feedback by status" className={styles.counts}>
        {Object.entries(statusLabels).map(([status, label]) => {
          const count = totals.get(status as keyof typeof statusLabels);
          return count ? <li key={status}>{count} {label.toLowerCase()}</li> : null;
        })}
      </ul>
    </div>
  </header>;
}

export async function InboxVersions({ project, release }: { project: ProjectScope; release?: string }) {
  const builds = await prisma.release.findMany({
    where: { project, deletedAt: null, OR: [{ status: "PUBLISHED" }, { feedbackReports: { some: {} } }] },
    select: {
      id: true, versionName: true, versionCode: true, status: true,
      project: { select: { name: true, slug: true } },
      _count: { select: { feedbackReports: true } },
    },
    orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
  });
  const targets = new Map<string, Set<string>>();
  for (const build of builds) {
    if (build.status !== "PUBLISHED" || build.versionName.length > 32) continue;
    const versions = targets.get(build.project.slug) ?? new Set<string>();
    versions.add(build.versionName);
    targets.set(build.project.slug, versions);
  }
  const current = builds.find(item => item.id === release);
  return <>
    <InboxPicker label="Filter by version" app={project.slug} release={release ?? ""}
      title={current ? versionLabel(current.versionName) : "All versions"}>
      <option value="">All versions</option>
      {builds.filter(build => build._count.feedbackReports).map(build => (
        <option key={build.id} value={build.id}>
          {!project.slug && build.project.name + " · "}{versionLabel(build.versionName)} (#{build.versionCode})
        </option>
      ))}
    </InboxPicker>
    {Array.from(targets, ([slug, versions]) => <datalist key={slug} id={"versions-" + slug}>
      {Array.from(versions, name => <option key={name} value={name} />)}
    </datalist>)}
  </>;
}
