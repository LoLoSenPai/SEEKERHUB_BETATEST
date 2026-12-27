import Link from "next/link";
import { ArrowRight, Compass } from "lucide-react";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { buttonVariants } from "@/src/components/ui/button";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { publicUpdates } from "@/src/features/betas/library-updates";
import { buildLabel } from "@/src/features/feedback/feedback";
import { AppIcon } from "@/src/features/project-media/app-media";
import { getLibraryIcons } from "@/src/features/project-media/queries";
import { getAccessibleReleasesForUser, getTesterIdentity } from "@/src/features/projects/queries";
import { latestApps, lastRequested } from "@/src/features/tester/latest-apps";
import { LibraryFeedback, prioritizeThreads, threadPriority } from "@/src/features/tester/library-feedback";
import type { AccessDecision } from "@/src/lib/access";
import { prisma } from "@/src/lib/db";
import { requireTesterSession } from "@/src/lib/session";
import { getTesterIdentityLabel } from "@/src/lib/tester-identity";

function accessAction({ reasons }: AccessDecision) {
  if (reasons.some(reason => reason.blocking && reason.code.startsWith("SGT_"))) return "Verify Seeker to download";
  if (reasons.some(reason => reason.code === "INVITE_FULL")) return "Invitation full";
  if (reasons.some(reason => reason.code === "WALLET_REQUIRED")) return "Connect wallet";
  return "Access action needed";
}

function EmptyLibrary() {
  const explore = openBetasEnabled();
  return (
    <div className="rounded-[1.5rem] border border-border bg-card p-6">
      <h2 className="text-xl font-bold">No betas yet</h2>
      <p className="mt-2 max-w-lg text-sm leading-6 text-muted-foreground">
        {explore ? "Join a beta in Explore or open a publisher’s invitation to start testing." :
          "Open a publisher’s invitation or link the wallet you used for beta access."}
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        {explore && <Link href="/explore" className={buttonVariants()}><Compass aria-hidden="true" className="size-5" />Explore betas</Link>}
        <Link href="/tester/account" className={buttonVariants({ variant: "secondary" })}>Go to account</Link>
      </div>
    </div>
  );
}

export default async function TesterDashboardPage() {
  const session = await requireTesterSession();
  const { user } = session;
  const [accessible, tester] = await Promise.all([
    getAccessibleReleasesForUser(user.id),
    getTesterIdentity(user.id),
  ]);
  const releases = accessible.filter(release => release.decision.canViewMetadata);
  const projects = new Map(releases.map(release => [release.id, release.projectId]));
  const versions = Map.groupBy(releases, release => release.projectId);
  const entries = latestApps(releases);
  const [icons, updates, reports] = await Promise.all([
    getLibraryIcons(entries),
    publicUpdates(entries, user.id),
    // Threads belong to the build originally tested, not necessarily the newest one.
    releases.length ? prisma.feedbackReport.findMany({
      where: { userId: user.id, releaseId: { in: [...projects.keys()] } },
      select: { id: true, title: true, releaseId: true, status: true, repliedAt: true, replyReadAt: true },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    }) : [],
  ]);
  const threads = Map.groupBy(reports, report => projects.get(report.releaseId));
  const library = entries.map(release => {
    const messages = prioritizeThreads(threads.get(release.projectId) ?? []);
    const priority = messages.length ? threadPriority(messages[0]) : 0;
    return {
      release, messages, priority, last: lastRequested(versions.get(release.projectId) ?? []),
      media: icons.get(release.projectId) ?? [], upcoming: updates.get(release.projectId),
    };
  }).sort((a, b) => b.priority - a.priority);

  return (
    <DashboardFrame kind="tester" currentPath="/tester" title="My betas" subtitle=""
      isGuest={Boolean(user.isAnonymous)}
      identityLabel={getTesterIdentityLabel({ ...user, wallets: tester?.wallets })}
      identityWalletAddress={(tester?.wallets.find(wallet => wallet.isPrimary) ?? tester?.wallets[0])?.address}>
      {user.isAnonymous && (
        <div className="mb-5 rounded-2xl border border-brand/25 bg-brand/5 p-4 text-sm">
          Your betas are saved in this browser. <Link href="/tester/account" className="font-semibold underline">Add account recovery</Link> to keep your access.
        </div>
      )}
      {library.length ? (
        <div className="workspace-enter grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {library.map(({ release, last, media, messages, upcoming }) => {
            const { decision, project } = release;
            const update = last && last.id !== release.id;
            const action = !decision.canDownload ? accessAction(decision) :
              update ? "Open new build" : last ? "Resume testing" : "Open beta";
            return (
              <article key={release.projectId} className="flex min-w-0 flex-col rounded-[1.5rem] border border-border bg-card [overflow-wrap:anywhere] transition hover:border-brand/50 hover:shadow-md">
                <Link href={"/tester/releases/" + release.id} className="group flex flex-1 flex-col gap-4 rounded-[1.5rem] p-5">
                  <div className="flex items-center gap-4">
                    <AppIcon media={media} name={project.name} className="size-14" />
                    <div className="min-w-0">
                      <h2 className="text-lg font-bold tracking-tight">{project.name}</h2>
                      <p className="text-sm text-muted-foreground">Version {buildLabel(release)}</p>
                    </div>
                  </div>
                  {update ? (
                    <span className="w-fit rounded-full bg-brand-soft px-3 py-1 text-xs font-bold">Newer build available</span>
                  ) : project.description && (
                    <p className="line-clamp-2 text-sm leading-6 text-muted-foreground">{project.description}</p>
                  )}
                  <span className="mt-auto flex items-center justify-between gap-2 text-sm font-bold text-brand group-hover:underline">
                    {action}<ArrowRight className="size-5 shrink-0" aria-hidden="true" />
                  </span>
                </Link>
                {update && (
                  <div className="mx-5 flex flex-wrap items-center justify-between gap-x-3 border-t border-border py-2 text-sm">
                    <span className="text-muted-foreground">Last APK requested: {buildLabel(last)}</span>
                    <Link href={"/tester/releases/" + last.id} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">
                      Open that build{last.canSubmitFeedback && " to give feedback"}
                    </Link>
                  </div>
                )}
                {upcoming && <Link href={"/beta/" + upcoming.id} prefetch={false}
                  className="mx-5 flex min-h-12 items-center justify-between gap-2 border-t border-border py-3 text-sm font-bold text-brand hover:underline">
                  View new public beta · {upcoming.version}<ArrowRight aria-hidden="true" className="size-4 shrink-0" />
                </Link>}
                <LibraryFeedback threads={messages} />
              </article>
            );
          })}
        </div>
      ) : <EmptyLibrary />}
    </DashboardFrame>
  );
}
