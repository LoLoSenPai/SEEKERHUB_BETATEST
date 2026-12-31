import Link from "next/link";
import { WorkspaceArt } from "@/src/components/brand/workspace-art";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { buttonVariants } from "@/src/components/ui/button";
import { buildLabel, hasUnreadReply, reportFollowUpSelect } from "@/src/features/feedback/feedback";
import { ReplyNotice } from "@/src/features/feedback/feedback-notice";
import { AcceptRetest, DisableEmails, MarkReplyRead, RetestActions } from "@/src/features/feedback/report-actions";
import { retestCheck } from "@/src/features/feedback/retest-access";
import { RetestHistory } from "@/src/features/feedback/retest-history";
import { ReportCard } from "@/src/features/feedback/report-card";
import { getAccessibleReleasesForUser, getTesterIdentity } from "@/src/features/projects/queries";
import { prioritizeThreads } from "@/src/features/tester/library-feedback";
import { prisma } from "@/src/lib/db";
import { requireTesterSession } from "@/src/lib/session";
import { getLiveLinks } from "@/src/features/store-feedback/catalog";
import { LiveLinks } from "@/src/features/store-feedback/live-links";
import { getTesterIdentityLabel } from "@/src/lib/tester-identity";
import { activeBetaRelease, availability, betaAccessSelect, openBetasEnabled } from "@/src/features/betas/policy";

export default async function TesterFeedbackPage({ searchParams }: {
  searchParams: Promise<{ app?: string }>;
}) {
  const session = await requireTesterSession("/tester/feedback");
  const [releases, tester, links, query] = await Promise.all([
    getAccessibleReleasesForUser(session.user.id),
    getTesterIdentity(session.user.id),
    getLiveLinks({ sessionId: session.session?.id }),
    searchParams,
  ]);
  const byId = new Map(releases.map((release) => [release.id, release]));
  const reports = await prisma.feedbackReport.findMany({
    where: { userId: session.user.id, releaseId: { in: [...byId.keys()] } },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    select: {
      ...reportFollowUpSelect, updatedAt: true, notifyByEmail: true, retestInviteOffered: true,
      id: true, releaseId: true, title: true, description: true, severity: true, createdAt: true,
      type: true, sentiment: true, status: true, targetVersion: true, builderReply: true, repliedAt: true, replyReadAt: true,
    },
  });
  const apps = new Map(links.map(link => [link.projectId, link.name]));
  for (const report of reports) {
    const release = byId.get(report.releaseId);
    if (release) apps.set(release.projectId, release.project.name);
  }
  const selected = query.app && apps.has(query.app) ? query.app : undefined;
  const liveLinks = selected ? links.filter(link => link.projectId === selected) : links;
  const history = prioritizeThreads(selected ? reports.filter(report => byId.get(report.releaseId)?.projectId === selected) : reports);
  const unread = history.filter(hasUnreadReply);
  const targets = reports.flatMap(report => report.status === "READY_TO_RETEST" && report.targetReleaseId
    && !byId.has(report.targetReleaseId) ? [report.targetReleaseId] : []);
  const joinable = openBetasEnabled() && targets.length ? await prisma.betaListing.findMany({
    where: { review: "APPROVED", releaseId: { in: targets }, release: activeBetaRelease },
    select: { ...betaAccessSelect, releaseId: true, release: { select: { projectId: true, _count: { select: { enrollments: true } } } } },
  }) : [];

  return (
    <DashboardFrame kind="tester" currentPath="/tester/feedback" title="Feedback"
      subtitle=""
      isGuest={Boolean(session.user.isAnonymous)}
      identityLabel={getTesterIdentityLabel({ ...session.user, wallets: tester?.wallets })}
      identityWalletAddress={(tester?.wallets.find((wallet) => wallet.isPrimary) ?? tester?.wallets[0])?.address}>
      {apps.size > 1 && <nav aria-label="Filter by app" className="mb-5 flex flex-wrap gap-2">
        {[["", "All apps"], ...apps].map(([id, name]) =>
          <Link key={id} prefetch={false} href={id ? "/tester/feedback?app=" + encodeURIComponent(id) : "/tester/feedback"}
            aria-current={(selected ?? "") === id ? "page" : undefined}
            className="flex min-h-10 max-w-full items-center rounded-lg border border-border px-3 text-sm font-semibold [overflow-wrap:anywhere] hover:border-brand aria-[current=page]:border-brand aria-[current=page]:bg-brand-soft aria-[current=page]:text-brand">
            {name}
          </Link>)}
      </nav>}
      <LiveLinks links={liveLinks} />
      {!!liveLinks.length && !!history.length && <h2 className="mb-3 font-semibold">Beta feedback</h2>}
      {unread.length ? <ReplyNotice count={unread.length} href={"#" + unread[0].id} /> : null}
      {history.length ? (
        <div className="grid gap-4">
          {history.map((report) => {
            const release = byId.get(report.releaseId);
            if (!release) return null;
            const target = report.targetReleaseId ? byId.get(report.targetReleaseId) : null;
            const beta = joinable.find(item => item.releaseId === report.targetReleaseId &&
              item.release.projectId === release.projectId && availability(item, item.release._count.enrollments) === "open");
            const isUnread = hasUnreadReply(report);
            const retestAction = report.status === "READY_TO_RETEST" && (
              target?.canSubmitFeedback && target.projectId === release.projectId ? (
                <section className="grid justify-items-start gap-3">
                  <Link href={"/tester/releases/" + target.id} className={buttonVariants({ variant: "secondary", className: "h-auto min-h-11 max-w-full py-2" })}>
                    Retest {buildLabel(target)}
                  </Link>
                  <RetestActions key={report.updatedAt.toISOString()} id={report.id} releaseId={target.id} updatedAt={report.updatedAt.toISOString()} />
                </section>
              ) : target && target.projectId === release.projectId && retestCheck(target.decision).kind === "verify" ? (
                <Link href={"/tester/releases/" + target.id} className={buttonVariants({ variant: "secondary" })}>
                  {target.decision.reasons.some(reason => reason.code.startsWith("SGT_")) ? "Verify SGT to retest" : "Connect wallet to retest"}
                </Link>
              ) : beta ? (
                <Link href={"/beta/" + beta.id} className={buttonVariants({ variant: "secondary" })}>Join beta to retest</Link>
              ) : !target && report.retestInviteOffered && report.targetReleaseId ? (
                <AcceptRetest id={report.id} releaseId={report.targetReleaseId} />
              ) : <p className="text-sm font-semibold">This retest build is unavailable. Ask the builder for access or an updated target.</p>
            );
            return (
              <ReportCard key={report.id} report={report} unread={isUnread} retestAction={retestAction}
                canReply={release.canSubmitFeedback && report.status !== "CLOSED"}
                href={`/tester/releases/${release.id}`} releaseName={release.project.name + " · " + buildLabel(release)}>
                {!release.canSubmitFeedback && report.status !== "CLOSED" && (
                  <Link href={"/tester/releases/" + release.id} className="font-semibold underline">Check access to reply</Link>
                )}
                <RetestHistory results={report.retests} label={id => {
                  const build = byId.get(id);
                  return build?.projectId === release.projectId ? buildLabel(build) : undefined;
                }} />
                <div className="flex flex-wrap items-center gap-3">
                  {isUnread && report.repliedAt ? <MarkReplyRead id={report.id} repliedAt={report.repliedAt.toISOString()} /> : null}
                  {report.notifyByEmail && <DisableEmails id={report.id} />}
                </div>
              </ReportCard>
            );
          })}
        </div>
      ) : liveLinks.length ? null : (
        <div className="rounded-2xl border border-border bg-card px-6 py-10 text-center">
          <WorkspaceArt scene="mail" />
          <h2 className="mt-4 text-xl font-bold">No beta feedback yet</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">Open the build you tested in My betas to send feedback.</p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            {!releases.length && openBetasEnabled() && <Link href="/explore" className={buttonVariants()}>Explore betas</Link>}
            <Link href="/tester" className={buttonVariants({ variant: "secondary" })}>Go to My betas</Link>
          </div>
        </div>
      )}
    </DashboardFrame>
  );
}
