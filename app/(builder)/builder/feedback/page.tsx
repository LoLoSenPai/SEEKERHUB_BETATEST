import { FlaskConical } from "lucide-react";
import Link from "next/link";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { getLiveLinks } from "@/src/features/store-feedback/catalog";
import { LiveLinks } from "@/src/features/store-feedback/live-links";
import { ProjectFrame } from "@/src/components/layout/project-frame";
import { buttonVariants } from "@/src/components/ui/button";
import { EmptyState } from "@/src/components/ui/empty-state";
import { FeedbackInbox } from "@/src/features/feedback/feedback-inbox";
import { FeedbackEmailToggle } from "@/src/features/builders/feedback-emails";
import { getInboxBuilds, InboxHeader, InboxVersions } from "@/src/features/feedback/feedback-inbox-header";
import { reportFollowUpSelect } from "@/src/features/feedback/feedback";
import styles from "@/src/features/feedback/feedback-inbox.module.css";
import { prisma } from "@/src/lib/db";
import { getWorkspaceSession } from "@/src/features/projects/workspace";

type Query = Partial<Record<"app" | "cursor" | "before" | "release", string | string[]>>;

function first(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value) || undefined;
}

export default async function BuilderFeedbackPage({ searchParams }: { searchParams: Promise<Query> }) {
  const session = await getWorkspaceSession();
  const query = await searchParams;
  const app = first(query.app);
  const cursor = first(query.cursor);
  const before = Date.parse(first(query.before) ?? "");
  const release = first(query.release);
  const project = { ownerId: session.user.id, deletedAt: null, ...(app ? { slug: app } : {}) };
  const scope = { deletedAt: null, project, ...(release ? { id: release } : {}) };
  const [liveLinks, builds, reports] = await Promise.all([
    release ? [] : getLiveLinks({ sessionId: session.session?.id, publisher: true, slug: app }),
    getInboxBuilds(project), prisma.feedbackReport.findMany({
    where: {
      release: scope,
      ...(cursor && Number.isFinite(before) ? { OR: [
        { updatedAt: { lt: new Date(before) } }, { updatedAt: new Date(before), id: { lt: cursor } },
      ] } : cursor ? { id: { lt: cursor } } : {}),
    },
    select: {
      id: true, type: true, title: true, description: true, severity: true, sentiment: true,
      createdAt: true, updatedAt: true, status: true, builderReply: true, targetVersion: true, repliedAt: true,
      ...reportFollowUpSelect,
      release: { select: { id: true, versionName: true, versionCode: true, project: { select: { name: true, slug: true } } } },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: 51,
  })]);
  const targets = builds.filter(build => build.status === "PUBLISHED").map(({ id, versionName, versionCode, project }) =>
    ({ id, versionName, versionCode, slug: project.slug }));
  const visible = reports.slice(0, 50);
  const params = new URLSearchParams();
  if (app) params.set("app", app);
  const allVersions = app ? `/builder/feedback?${params}` : "/builder/feedback";
  if (release) params.set("release", release);
  const latest = release ? `/builder/feedback?${params}` : allVersions;
  if (reports.length > 50) {
    params.set("cursor", visible[visible.length - 1].id);
    params.set("before", visible[visible.length - 1].updatedAt.toISOString());
  }

  const header = <InboxHeader app={app} scope={scope} mixed={!!liveLinks.length} />;
  const content = (
    <>
      <LiveLinks links={liveLinks} publisher />
      {!!liveLinks.length && !!builds.length && <h2 className="mb-3 flex items-center gap-2 text-lg font-bold">
        <FlaskConical size={18} className="text-brand" aria-hidden />Beta feedback
      </h2>}
      {!visible.length && release && <div className="my-4"><InboxVersions builds={builds} project={project} release={release} /></div>}
      {visible.length ? (
        <FeedbackInbox key={JSON.stringify([app, release, cursor])} reports={visible} targets={targets} showApp={!app}
          latestHref={cursor ? latest : undefined} olderHref={reports.length > 50 ? `/builder/feedback?${params}` : undefined}>
          <InboxVersions builds={builds} project={project} release={release} />
        </FeedbackInbox>
      ) : cursor || release ? (
        <EmptyState title={cursor ? "No older feedback" : "No feedback for this build"}
          description="Try another version or return to the latest reports."
          action={<Link href={cursor ? latest : allVersions} className={buttonVariants()}>{cursor ? "Latest feedback" : "All versions"}</Link>} />
      ) : liveLinks.length && !builds.length ? null : (
        <EmptyState title="No beta feedback yet" description="Once testers try a beta build, their reports will appear here. Share an invite from your app to get started."
          action={<Link href="/builder" className={buttonVariants()}>Open my apps</Link>} />
      )}
      <footer className={styles.footer}>
        <FeedbackEmailToggle enabled={session.builderProfile?.feedbackEmails ?? false} />
      </footer>
    </>
  );
  if (app) return <ProjectFrame slug={app}>{header}{content}</ProjectFrame>;
  return <DashboardFrame kind="builder" currentPath="/builder/feedback" title="Tester feedback"
    customHeader={header} subtitle="" identityLabel={session.user.email} identityName={session.user.name}>{content}</DashboardFrame>;
}
