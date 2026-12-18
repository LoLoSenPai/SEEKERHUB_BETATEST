import Link from "next/link";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { buttonVariants } from "@/src/components/ui/button";
import { hasUnreadReply, indexAppLinks } from "@/src/features/feedback/feedback";
import { ReplyNotice } from "@/src/features/feedback/feedback-notice";
import { MarkReplyRead } from "@/src/features/feedback/report-actions";
import { ReportCard } from "@/src/features/feedback/report-card";
import { getAccessibleReleasesForUser, getTesterIdentity } from "@/src/features/projects/queries";
import { prisma } from "@/src/lib/db";
import { requireTesterSession } from "@/src/lib/session";
import { getTesterIdentityLabel } from "@/src/lib/tester-identity";

export default async function TesterFeedbackPage() {
  const session = await requireTesterSession("/tester/feedback");
  const [releases, tester, builder] = await Promise.all([
    getAccessibleReleasesForUser(session.user.id),
    getTesterIdentity(session.user.id),
    prisma.builderProfile.findUnique({ where: { userId: session.user.id }, select: { id: true } }),
  ]);
  const byId = new Map(releases.map((release) => [release.id, release]));
  const appLink = indexAppLinks(releases);
  const reports = await prisma.feedbackReport.findMany({
    where: { userId: session.user.id, releaseId: { in: [...byId.keys()] } },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    select: {
      id: true, releaseId: true, title: true, description: true, severity: true, createdAt: true,
      type: true, sentiment: true, status: true, targetVersion: true, builderReply: true, repliedAt: true, replyReadAt: true,
    },
  });
  const unread = reports.filter(hasUnreadReply);
  const history = [...unread, ...reports.filter((report) => !hasUnreadReply(report))];

  return (
    <DashboardFrame kind="tester" currentPath="/tester/feedback" title="Feedback"
      subtitle="Track your reports, read replies and try updated builds."
      canBuild={Boolean(builder)} isGuest={Boolean(session.user.isAnonymous)}
      identityLabel={getTesterIdentityLabel({ ...session.user, wallets: tester?.wallets })}
      identityWalletAddress={(tester?.wallets.find((wallet) => wallet.isPrimary) ?? tester?.wallets[0])?.address}>
      {unread.length ? <ReplyNotice count={unread.length} href={"#" + unread[0].id} /> : null}
      {history.length ? (
        <div className="grid gap-4">
          {history.map((report) => {
            const release = byId.get(report.releaseId);
            if (!release) return null;
            const link = appLink(release.projectId, report);
            const isUnread = hasUnreadReply(report);
            return (
              <ReportCard key={report.id} report={report} unread={isUnread}
                href={`/tester/releases/${release.id}`} releaseName={release.project.name + " · " + release.versionName}>
                <div className="flex flex-wrap items-center gap-3">
                  {isUnread && report.repliedAt ? <MarkReplyRead id={report.id} repliedAt={report.repliedAt.toISOString()} /> : null}
                  {link ? <Link href={link.href} className={buttonVariants({ variant: "secondary", className: "h-auto min-h-11 max-w-full py-2" })}>
                    {link.label}
                  </Link> : null}
                </div>
              </ReportCard>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-card p-6">
          <h2 className="font-semibold">No feedback to show yet</h2>
          <p className="mt-2 text-sm text-muted-foreground">After testing an app, open it from My apps to send a report.</p>
          <Link href="/tester" className="mt-4 inline-block text-sm font-semibold underline">Go to My apps</Link>
        </div>
      )}
    </DashboardFrame>
  );
}
