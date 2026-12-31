import Link from "next/link";
import { ArrowRight, ArrowUpCircle, Compass, KeyRound } from "lucide-react";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { buttonVariants } from "@/src/components/ui/button";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { publicUpdates } from "@/src/features/betas/library-updates";
import { buildLabel } from "@/src/features/feedback/feedback";
import { AppBanner, AppIcon } from "@/src/features/project-media/app-media";
import { WorkspaceArt } from "@/src/components/brand/workspace-art";
import { getLibraryIcons } from "@/src/features/project-media/queries";
import { getAccessibleReleasesForUser, getTesterIdentity } from "@/src/features/projects/queries";
import { latestApps, lastRequested } from "@/src/features/tester/latest-apps";
import { getLibraryBanners } from "@/src/features/tester/library-banners.server";
import { librarySummary } from "@/src/features/tester/library-summary";
import { LibraryFeedback, prioritizeThreads, threadPriority } from "@/src/features/tester/library-feedback";
import type { AccessDecision } from "@/src/lib/access";
import { prisma } from "@/src/lib/db";
import { requireTesterSession } from "@/src/lib/session";
import { getLiveLinks } from "@/src/features/store-feedback/catalog";
import { StoreActivity } from "@/src/features/store-feedback/live-links";
import { InboxRefresh } from "@/src/features/store-feedback/inbox-refresh";
import { ListingIcon } from "@/src/features/store-feedback/listing-media";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { libraryByProject } from "@/src/features/tester/library-by-project";
import { getTesterIdentityLabel } from "@/src/lib/tester-identity";
import { cn } from "@/src/lib/utils";

function accessAction({ reasons }: AccessDecision) {
  if (reasons.some(reason => reason.blocking && reason.code.startsWith("SGT_"))) return "Verify Seeker to download";
  if (reasons.some(reason => reason.code === "INVITE_FULL")) return "Invitation full";
  if (reasons.some(reason => reason.code === "GROUP_REQUIRED")) return "Check tester group access";
  if (reasons.some(reason => reason.code === "WALLET_NOT_ALLOWLISTED")) return "Connect an eligible wallet";
  if (reasons.some(reason => reason.code === "WALLET_REQUIRED")) return "Connect wallet";
  return "Access action needed";
}

function EmptyLibrary() {
  const explore = openBetasEnabled();
  const store = explore && isStoreImportEnabled();
  return (
    <div className="grid justify-items-center rounded-2xl border border-border bg-card px-5 py-10 text-center">
      <div className="mb-4"><WorkspaceArt scene="package" /></div>
      <h2 className="text-xl font-bold">{store ? "Find your first app" : "No betas yet"}</h2>
      <p className="mt-2 max-w-lg text-sm leading-6 text-muted-foreground">
        {store ? "Try a beta, share feedback on a Store app or open an invitation from a publisher." :
          explore ? "Join a beta in Explore or open a publisher’s invitation to start testing." :
          "Open a publisher’s invitation or link the wallet you used for beta access."}
      </p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
        {explore && <Link href="/explore" className={buttonVariants()}><Compass aria-hidden="true" className="size-5" />Explore betas</Link>}
        {store ? <Link href="/explore?view=store" className={buttonVariants({ variant: "outline" })}>Browse Store apps</Link> :
          <Link href="/tester/account" className={buttonVariants({ variant: "outline" })}>Go to account</Link>}
      </div>
    </div>
  );
}

export default async function TesterDashboardPage() {
  const session = await requireTesterSession();
  const { user } = session;
  const [accessible, tester, liveLinks] = await Promise.all([
    getAccessibleReleasesForUser(user.id),
    getTesterIdentity(user.id),
    getLiveLinks({ sessionId: session.session?.id }),
  ]);
  const releases = accessible.filter(release => release.decision.canViewMetadata);
  const projects = new Map(releases.map(release => [release.id, release.projectId]));
  const versions = Map.groupBy(releases, release => release.projectId);
  const entries = latestApps(releases);
  const [icons, banners, updates, reports] = await Promise.all([
    getLibraryIcons(entries),
    getLibraryBanners(entries),
    // Compare public offers to the newest visible build, not an older fallback.
    publicUpdates(Array.from(versions.values(), builds => builds[0]), user.id),
    // Threads belong to the build originally tested, not necessarily the newest one.
    releases.length ? prisma.feedbackReport.findMany({
      where: { userId: user.id, releaseId: { in: [...projects.keys()] } },
      select: { id: true, title: true, releaseId: true, status: true, repliedAt: true, replyReadAt: true },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    }) : [],
  ]);
  const threads = Map.groupBy(reports, report => projects.get(report.releaseId));
  const betas = entries.map(release => {
    const builds = versions.get(release.projectId)!;
    const locked = builds[0] !== release ? builds[0] : undefined;
    const last = lastRequested(builds);
    const update = release.decision.canDownload && last && builds.indexOf(last) > builds.indexOf(release);
    const messages = prioritizeThreads(threads.get(release.projectId) ?? []);
    const priority = messages.length ? threadPriority(messages[0]) : 0;
    return {
      release, locked, last, update, messages, priority,
      media: icons.get(release.projectId) ?? [], banner: banners.get(release.projectId),
      upcoming: updates.get(release.projectId),
    };
  });
  const library = libraryByProject(betas, liveLinks);

  return (
    <DashboardFrame kind="tester" currentPath="/tester" title={liveLinks.length ? "My betas & Store apps" : "My betas"} subtitle=""
      isGuest={Boolean(user.isAnonymous)}
      identityLabel={getTesterIdentityLabel({ ...user, wallets: tester?.wallets })}
      identityWalletAddress={(tester?.wallets.find(wallet => wallet.isPrimary) ?? tester?.wallets[0])?.address}>
      {liveLinks.some(link => link.stale) && <InboxRefresh />}
      {user.isAnonymous && (
        <div className="mb-5 flex items-start gap-3 text-sm leading-6 text-muted-foreground">
          <KeyRound aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <p>Guest access works in this browser only. <Link href="/tester/account" className="font-semibold text-foreground underline underline-offset-4">Add account recovery</Link> before switching devices.</p>
        </div>
      )}
      {library.length ? (
        <div className="workspace-enter grid min-w-0 grid-cols-1 items-start gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {library.map(({ beta, store }) => {
            if (!beta) return <StoreActivity key={store.projectId} link={store} />;
            const { release, locked, last, update, media, banner, messages, upcoming } = beta;
            const { decision, project } = release;
            const summary = librarySummary(project.description);
            const action = !decision.canDownload ? accessAction(decision) :
              update ? "Open new build" : last === release ? "Resume testing" : "Open beta";
            return (
              <article key={release.projectId} className={cn(
                "min-w-0 rounded-2xl border bg-card [overflow-wrap:anywhere] transition-colors focus-within:border-brand hover:border-brand/60",
                update ? "border-brand/50" : "border-border",
              )}>
                <Link href={"/tester/releases/" + release.id} prefetch={false}
                  className="group block rounded-2xl focus-visible:outline-2 focus-visible:outline-ring">
                  {banner && <AppBanner media={[banner]} className="rounded-b-none border-b border-border" />}
                  <div className={cn("flex flex-col gap-3 rounded-2xl p-4 sm:p-5",
                    !banner && "bg-linear-to-br from-brand-soft/70 via-card to-card")}>
                    <div className="flex items-center gap-3">
                      {media.some(item => item.kind === "ICON") ? (
                        <AppIcon media={media} name={project.name} className="size-14" />
                      ) : store?.icon ? <ListingIcon src={store.icon} name={store.name} /> : (
                        <span aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-2xl border border-brand/20 bg-brand-soft text-2xl font-bold uppercase text-brand">
                          {Array.from(project.name)[0]}
                        </span>
                      )}
                      <div className="min-w-0">
                        <h2 dir="auto" className="text-lg font-bold leading-tight tracking-tight">{project.name}</h2>
                        <p className="mt-1 text-sm text-muted-foreground">Beta {buildLabel(release)}</p>
                      </div>
                    </div>
                    {update ? (
                      <span className="inline-flex w-fit items-center gap-2 rounded-lg bg-brand-soft px-2.5 py-1.5 text-xs font-bold text-brand">
                        <ArrowUpCircle aria-hidden="true" className="size-4 shrink-0" />Newer build available
                      </span>
                    ) : summary && (
                      <p dir="auto" className="line-clamp-2 text-sm leading-6 text-muted-foreground">{summary}</p>
                    )}
                    <span className={cn(
                      "mt-1 flex min-h-11 items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm font-bold transition-colors",
                      update ? "bg-brand text-card group-hover:opacity-90" :
                        "bg-brand-soft text-brand group-hover:bg-brand group-hover:text-card",
                    )}>
                      {action}<ArrowRight className="size-5 shrink-0" aria-hidden="true" />
                    </span>
                  </div>
                </Link>
                {locked && (
                  <Link href={"/tester/releases/" + locked.id} prefetch={false}
                    className="mx-4 flex min-h-12 items-center justify-between gap-3 border-t border-border py-3 text-sm text-muted-foreground underline-offset-4 hover:underline sm:mx-5">
                    <span>Newer beta {buildLabel(locked)} · {last === locked ? "Last APK requested" : "Access required"}
                      <span className="block font-bold text-brand">{accessAction(locked.decision)}</span>
                    </span>
                    <KeyRound aria-hidden="true" className="size-5 shrink-0 text-brand" />
                  </Link>
                )}
                {last && last !== release && last !== locked && (
                  <div className="mx-4 flex flex-wrap items-center justify-between gap-x-3 border-t border-border py-2 text-sm sm:mx-5">
                    <span className="text-muted-foreground">Last APK requested: {buildLabel(last)}</span>
                    <Link href={"/tester/releases/" + last.id} prefetch={false} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">
                      {last.decision.canDownload ? (last.canSubmitFeedback ? "Open that build to give feedback" : "Open that build") : accessAction(last.decision)}
                    </Link>
                  </div>
                )}
                {upcoming && <Link href={"/beta/" + upcoming.id} prefetch={false}
                  className="mx-4 flex min-h-12 items-center justify-between gap-2 border-t border-border py-3 text-sm font-bold text-brand hover:underline sm:mx-5">
                  View new public beta · {upcoming.version}<ArrowRight aria-hidden="true" className="size-4 shrink-0" />
                </Link>}
                <LibraryFeedback threads={messages} />
                {store && <div className="mx-4 sm:mx-5"><StoreActivity link={store} compact /></div>}
              </article>
            );
          })}
        </div>
      ) : <EmptyLibrary />}
    </DashboardFrame>
  );
}
