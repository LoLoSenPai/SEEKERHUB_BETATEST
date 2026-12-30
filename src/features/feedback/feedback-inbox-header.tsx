import Link from "next/link";
import { Grid2X2 } from "lucide-react";
import { LinkProgress } from "@/src/components/layout/link-progress";
import { prisma } from "@/src/lib/db";
import { statusLabels } from "./feedback";
import { InboxPicker } from "./feedback-inbox";
import styles from "./feedback-inbox.module.css";

type ProjectScope = { ownerId: string; deletedAt: null; slug?: string };
type ReleaseScope = { project: ProjectScope; deletedAt: null; id?: string };

function versionLabel(name: string) {
  return /^\d/.test(name) ? "v" + name : name;
}

export async function InboxHeader({ app, scope, mixed }: { app?: string; scope: ReleaseScope; mixed?: boolean }) {
  const [apps, counts] = await Promise.all([
    app ? [] : prisma.appProject.findMany({
      where: { ownerId: scope.project.ownerId, deletedAt: null },
      select: { name: true, slug: true }, orderBy: { name: "asc" },
    }),
    prisma.feedbackReport.groupBy({ by: ["status"], where: { release: scope }, _count: true }),
  ]);
  const totals = new Map(counts.map(row => [row.status, row._count]));
  return <header className={styles.header}>
    <div className={styles.heading}>
      {app ? <h2 className="text-xl font-bold">Tester feedback</h2> : <h1>Tester feedback</h1>}
      {counts.length > 0 && <ul aria-label="Beta feedback by status" className={styles.counts}>
        {mixed && <li className="font-bold">Beta</li>}
        {Object.entries(statusLabels).map(([status, label]) => {
          const count = totals.get(status as keyof typeof statusLabels);
          return count ? <li key={status}>{count} {label.toLowerCase()}</li> : null;
        })}
      </ul>}
      {app ? <Link href="/builder/feedback" className="text-sm font-bold text-brand hover:underline">
        All apps<LinkProgress label="All apps" />
      </Link> : <div className={styles.app}>
        <Grid2X2 aria-hidden="true" size={18} />
        <InboxPicker label="Filter by app" title="All apps">
          <option value="">All apps</option>
          {apps.map(item => <option key={item.slug} value={item.slug}>{item.name}</option>)}
        </InboxPicker>
      </div>}
    </div>
  </header>;
}

export function getInboxBuilds(project: ProjectScope) {
  return prisma.release.findMany({
    where: { project, deletedAt: null, OR: [{ status: "PUBLISHED" }, { feedbackReports: { some: {} } }] },
    select: {
      id: true, versionName: true, versionCode: true, status: true,
      project: { select: { name: true, slug: true } },
      _count: { select: { feedbackReports: true } },
    },
    orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
  });
}

export function InboxVersions({ builds, project, release }: {
  builds: Awaited<ReturnType<typeof getInboxBuilds>>; project: ProjectScope; release?: string;
}) {
  const current = builds.find(item => item.id === release);
  return <>
    <InboxPicker label="Filter by version" app={project.slug} release={release ?? ""}
      title={current ? versionLabel(current.versionName) + " (#" + current.versionCode + ")" : release ? "Build unavailable" : "All versions"}>
      {release && !current && <option value={release} disabled>Build unavailable</option>}
      <option value="">All versions</option>
      {builds.filter(build => project.slug || build._count.feedbackReports || build.id === release).map(build => (
        <option key={build.id} value={build.id}>
          {!project.slug && build.project.name + " · "}{versionLabel(build.versionName)} (#{build.versionCode})
        </option>
      ))}
    </InboxPicker>
  </>;
}
