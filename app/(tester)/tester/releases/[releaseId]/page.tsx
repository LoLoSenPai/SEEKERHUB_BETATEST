import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { BetaHero } from "@/src/features/tester/beta-hero";
import styles from "@/src/features/tester/beta.module.css";
import { ReportBeta } from "@/src/features/betas/report-form";
import { TestPlan } from "@/src/features/tester/test-plan";
import { lastRequested } from "@/src/features/tester/latest-apps";
import { needsAccountEmail } from "@/src/lib/workspace";
import { ReleaseActions } from "@/src/features/tester/release-actions";
import { WalletLinkCard } from "@/src/features/wallet/wallet-link-card";
import { getAccessibleReleasesForUser, getTesterRelease } from "@/src/features/projects/queries";
import { prisma } from "@/src/lib/db";
import { requireTesterSession } from "@/src/lib/session";
import { getTesterIdentityLabel } from "@/src/lib/tester-identity";
import { formatBytes } from "@/src/lib/utils";
import { AppScreenshots } from "@/src/features/project-media/app-media";
import { getProjectMedia } from "@/src/features/project-media/queries";

export default async function TesterReleaseDetailPage({ params }: { params: Promise<{ releaseId: string }> }) {
  const { releaseId } = await params;
  const session = await requireTesterSession(`/tester/releases/${releaseId}`);
  const result = await getTesterRelease(releaseId, session.user.id);
  if (!result?.decision.canViewMetadata) notFound();
  const { release, decision, user } = result;
  const [media, versions, recentView, checks] = await Promise.all([
    getProjectMedia(release.projectId, release.betaListing?.mediaIds),
    decision.canSubmitFeedback || release.accessPolicy?.allowPreviousReleases
      ? getAccessibleReleasesForUser(session.user.id, release.projectId) : [],
    prisma.releaseViewEvent.findFirst({ where: { releaseId, userId: session.user.id }, select: { id: true } }),
    release.changelog ? prisma.testCheck.findMany({ where: { releaseId, userId: session.user.id }, select: { task: true } }) : [],
  ]);
  const previous = release.accessPolicy?.allowPreviousReleases ? versions.filter(item => item.publishedAt < release.publishedAt) : [];
  const feedbackVersions = versions.filter(item => item.canSubmitFeedback);
  if (decision.canSubmitFeedback && !feedbackVersions.some(v => v.id === releaseId)) notFound();
  const walletBlock = decision.reasons.some((reason) => reason.blocking && ["WALLET_REQUIRED", "WALLET_NOT_ALLOWLISTED", "SGT_VERIFICATION_REQUIRED", "SGT_VERIFICATION_EXPIRED"].includes(reason.code));
  const seekerBlock = decision.reasons.some((reason) => reason.blocking && ["SGT_VERIFICATION_REQUIRED", "SGT_VERIFICATION_EXPIRED"].includes(reason.code));
  if (!recentView) await prisma.releaseViewEvent.create({ data: { releaseId, userId: session.user.id, deviceProfileId: user.deviceProfiles[0]?.id } });

  return <DashboardFrame kind="tester" currentPath={`/tester/releases/${release.id}`} title={release.project.name} subtitle={release.betaListing?.mode === "PUBLIC" ? "Public Android beta" : release.betaListing ? "Unlisted Android beta" : "Private Android beta"} compactHeader isGuest={Boolean(session.user.isAnonymous)} identityLabel={getTesterIdentityLabel({ ...session.user, wallets: user.wallets })} identityWalletAddress={(user.wallets.find((wallet) => wallet.isPrimary) ?? user.wallets[0])?.address}>
    <div className="workspace-enter mx-auto grid max-w-2xl grid-cols-1 items-start gap-x-12 xl:max-w-5xl xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="contents min-w-0 xl:block">
          <BetaHero
            project={release.project}
            media={media}
            version={release.versionName}
            size={release.buildAsset ? formatBytes(release.buildAsset.fileSizeBytes) : undefined}
            backHref="/tester"
          />
          {decision.canDownload ? <ReleaseActions releaseId={release.id} feedback={decision.canSubmitFeedback}
            versions={feedbackVersions.map(({ id, versionName, versionCode }) => ({ id, versionName, versionCode }))}
            lastRequestId={lastRequested(feedbackVersions)?.id}
            canEmail={Boolean(session.user.emailVerified && !session.user.isAnonymous && !needsAccountEmail(session.user.email))} /> :
            <div className="my-4 rounded-2xl bg-warm p-4 text-sm text-warm-foreground">
              <p className="font-bold">Complete access before downloading</p>
              {decision.reasons.filter(reason => reason.blocking).map(reason => <p key={reason.code} className="mt-2">{reason.message}</p>)}
            </div>}
          {walletBlock && <section><h2 className="mb-3 text-lg font-semibold">{seekerBlock ? "Verify Seeker access" : "Complete wallet access"}</h2>
            <WalletLinkCard linkedWallets={user.wallets} requiredSeeker={seekerBlock} showSeeker={seekerBlock} sgtContext={seekerBlock ? { releaseId: release.id } : undefined} />
          </section>}
        </div>
        <div className="mt-4 min-w-0 px-1 xl:mt-0">
          {(release.changelog || release.betaListing) && <TestPlan notes={release.changelog} focus={release.betaListing?.testingFocus} releaseId={release.id} completedTasks={checks.map(row => row.task)}
            progressKey={`seekerhub:tasks:${session.user.id}:${release.id}`} />}
          {decision.canDownload && <details className={styles.disclosure}>
            <summary>Installation help<ChevronDown aria-hidden="true" /></summary>
            <p>Open the APK from Downloads on Android. Only install builds from publishers you trust. Return to <Link className="font-semibold underline" href="/tester">My betas</Link> in this browser to leave feedback. You won’t need the original link.</p>
          </details>}
          {release.betaListing ? <div className="mb-3 text-sm">
            <Link className="inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-4" href={`/beta/${release.betaListing.id}`}>View beta listing</Link>
            <ReportBeta id={release.betaListing.id} />
          </div> : <Link className="inline-flex min-h-11 items-center text-sm font-semibold text-muted-foreground underline" href="/abuse" referrerPolicy="no-referrer">Report an unsafe app</Link>}
          <details className={styles.disclosure}>
            <summary>Release details<ChevronDown aria-hidden="true" /></summary>
            <div className="space-y-2">
              {release.project.description && <p className="whitespace-pre-wrap">{release.project.description}</p>}
              <p>{release.project.androidPackageName}</p>
              <p>Version code: {release.versionCode}{release.minSdk ? ` · Minimum Android SDK: ${release.minSdk}` : ""}{release.targetSdk ? ` · Target SDK: ${release.targetSdk}` : ""}</p>
              {previous.length > 0 && <div><h3 className="font-semibold text-foreground">Previous accessible builds</h3>
                {previous.map(item => <Link key={item.id} href={`/tester/releases/${item.id}`} className="mt-2 block underline">Version {item.versionName}</Link>)}
              </div>}
            </div>
          </details>
          <AppScreenshots media={media} />
          <div className="border-t border-border py-5 text-sm leading-6 text-muted-foreground">
            <h2 className="mb-1 font-bold text-foreground">Coming back later?</h2>
            <p>Find this build in <Link className="font-semibold underline" href="/tester">My betas</Link> and track replies in <Link className="font-semibold underline" href="/tester/feedback">Feedback</Link>.</p>
            {session.user.isAnonymous && <p className="mt-3">Guest access is saved in this browser only. <Link href="/tester/account" className="font-semibold underline">Set up account recovery</Link>.</p>}
          </div>
        </div>
    </div>
  </DashboardFrame>;
}
