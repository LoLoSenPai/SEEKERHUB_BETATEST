import Link from "next/link";
import { notFound } from "next/navigation";
import { format } from "date-fns";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { BuilderJourney } from "@/src/components/layout/builder-journey";
import { Badge } from "@/src/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/src/components/ui/card";
import { ReleasePolicyEditor } from "@/src/features/releases/access-policy-fields";
import { AccessPolicySummary } from "@/src/features/releases/access-policy-summary";
import { getReleaseForOwner } from "@/src/features/projects/queries";
import { getReleaseTesterCount } from "@/src/features/projects/builder-stats";
import { requireBuilderSession } from "@/src/lib/session";
import { formatBytes } from "@/src/lib/utils";
import { PendingSubmitButton } from "@/src/components/ui/pending-submit-button";
import { setReleaseArchivedAction, trashReleaseAction } from "@/src/features/releases/actions";
import { ReleaseUploadForm } from "@/src/features/releases/release-upload-form";
import { openBetasEnabled, visibilityRevision } from "@/src/features/betas/policy";
import { PublisherListing } from "@/src/features/betas/publisher-listing";
import { ChangeVisibility } from "@/src/features/betas/change-visibility";
import { appWideCounts, previousRelease, readInvitationDraft } from "@/src/features/releases/publication-context";
import { copyPolicy } from "@/src/features/releases/release-wizard";
import { prisma } from "@/src/lib/db";
import { releaseSharing, signerFingerprint } from "@/src/features/invites/share";
import { ReleaseSharing } from "@/src/features/invites/release-sharing";

export default async function BuilderReleaseDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; releaseId: string }>;
  searchParams: Promise<{ published?: string; invite?: string }>;
}) {
  const { slug, releaseId } = await params;
  const session = await requireBuilderSession();
  const release = await getReleaseForOwner(slug, releaseId, session.user.id);

  if (!release) {
    notFound();
  }
  const query = await searchParams;
  const { project, betaListing } = release;
  if (release.status === "DRAFT" && !betaListing) {
    const [previous, counts] = await Promise.all([
      previousRelease(prisma, release.projectId), appWideCounts(prisma, release.projectId),
    ]);
    const saved = readInvitationDraft(release.invitationDraft);
    const policy = release.accessPolicy ? copyPolicy(release.accessPolicy) : undefined;
    // A group deleted after validation must not silently turn into unrestricted access.
    if (policy && saved?.testerGroupId && !policy.testerGroupId) policy.testerGroupId = saved.testerGroupId;
    return <DashboardFrame kind="builder" currentPath="/builder" title={`${release.project.name}: prepare v${release.versionName}`} subtitle="Your APK is checked and saved. Finish the release details before sharing it." identityLabel={session.user.email}>
      <Link href={`/builder/apps/${slug}`} className="mb-4 inline-flex text-sm font-semibold text-brand">Back to {release.project.name}</Link>
      <Card id="draft" className="rounded-[1.75rem]">
        <CardHeader><div className="flex flex-wrap items-center gap-3"><CardTitle>Prepare your release</CardTitle><Badge>Draft</Badge></div><CardDescription>v{release.versionName} ({release.versionCode}) · {release.buildAsset ? formatBytes(release.buildAsset.fileSizeBytes) : "No APK"}</CardDescription></CardHeader>
        <CardContent>
          {release.invitationDraft != null && !saved ? <p role="alert" className="mb-4 text-danger">Saved link settings could not be read. Review the scope, places and expiration before publishing.</p> : null}
          <ReleaseUploadForm key={release.id} projectId={release.projectId} projectSlug={slug} projectName={release.project.name}
            openBetasEnabled={openBetasEnabled() && !project.betaSuspendedAt} publisherName={project.publisherName}
            packageName={release.project.androidPackageName} previous={previous} counts={counts}
            groups={release.project.testerGroups.map(({ id, name }) => ({ id, name }))}
            draft={{ id: release.id, version: release.versionName, policy, invitation: saved?.invitation,
              notes: !saved && release.changelog === "Draft release" ? "" : release.changelog }} />
        </CardContent>
      </Card>
      <form action={trashReleaseAction} className="mt-5"><input type="hidden" name="releaseId" value={release.id} /><input type="hidden" name="projectSlug" value={slug} /><PendingSubmitButton variant="ghost" idleLabel="Move draft to trash" pendingLabel="Moving draft..." /></form>
    </DashboardFrame>;
  }
  const { analytics, accessPolicy, previousListing } = release;
  const revision = visibilityRevision(release);
  const uniqueTesters = await getReleaseTesterCount(release);
  const signer = betaListing ? signerFingerprint(release.buildAsset) : null;

  return (
    <DashboardFrame
      kind="builder"
      currentPath="/builder"
      title={`${release.project.name} ${release.versionName}`}
      subtitle="Share this version, follow tester activity, and review feedback."
      identityLabel={session.user.email}
    >
      <BuilderJourney
        projectSlug={release.project.slug}
        current="review"
        releaseCount={release.project.releases.length}
        inviteCount={release.project.inviteLinks.length}
        downloadCount={release.downloadEvents.length}
      />
      {betaListing?.reapprovalRequired && !project.betaSuspendedAt &&
        <p className="mb-4 text-sm" role="status">Visibility changes and downloads are paused until a fresh admin approval.</p>}
      {openBetasEnabled() && release.status === "PUBLISHED" && !project.betaSuspendedAt && !betaListing?.reapprovalRequired && accessPolicy &&
        <div className="mb-4 flex flex-wrap items-center gap-3 has-[form]:block">
          <span className="text-sm font-bold has-[+form]:hidden">Visibility: {betaListing ? betaListing.mode === "PUBLIC" ? "Public" : "Unlisted" : "Private"}</span>
          <ChangeVisibility key={revision} releaseId={release.id} revision={revision} current={betaListing?.mode ?? "PRIVATE"}
            publisherName={previousListing?.publisherName ?? project.publisherName ?? ""}
            category={previousListing?.category ?? "OTHER"} testingFocus={previousListing?.testingFocus ?? ""}
            maxSeats={previousListing?.maxSeats ?? null} closesAt={previousListing?.closesAt?.toISOString() ?? null}
            enrolled={release._count.enrollments} requiresWallet={accessPolicy.requireLinkedWallet}
            requiresSgt={accessPolicy.requireVerifiedSeeker} needsSigner={!release.buildAsset?.signerSha256}
            restricted={Boolean(accessPolicy.testerGroupId || accessPolicy.walletEntries.length)} />
        </div>}
      <div className="mb-6">
        {betaListing ? <PublisherListing release={release} /> : release.status === "PUBLISHED" ?
          <ReleaseSharing sharing={releaseSharing(release, project.inviteLinks, query.invite)} href={`/builder/apps/${slug}/invites?releaseId=${release.id}`}
            title={query.published ? "Your release is published" : "Share this release"} />
          : <p role="status" className="rounded-xl border border-border p-4 text-sm">This version is archived. Republish it below to restore downloads.</p>}
      </div>
      <div className={betaListing ? "min-w-0" : "grid gap-6 xl:grid-cols-[1.1fr_0.9fr]"}>
        <Card className="rounded-[1.75rem]">
          <CardHeader>
            <div className="flex flex-wrap items-center gap-3">
              <CardTitle>Release metadata</CardTitle>
              {!betaListing && <Badge>Private</Badge>}
              <Badge variant="brand">{release.status}</Badge>
            </div>
            <CardDescription>Server-side finalized after the APK reached private storage.</CardDescription>
          </CardHeader>
          <CardContent className="grid min-w-0 gap-4 text-sm text-foreground">
            <div className="grid gap-3 sm:grid-cols-2">
              <div><span className="text-muted-foreground">Version</span><div className="mt-1 font-semibold">{release.versionName} ({release.versionCode})</div></div>
              <div><span className="text-muted-foreground">Published</span><div className="mt-1 font-semibold">{format(release.publishedAt, "PPP p")}</div></div>
              <div><span className="text-muted-foreground">APK size</span><div className="mt-1 font-semibold">{release.buildAsset ? formatBytes(release.buildAsset.fileSizeBytes) : "Unknown"}</div></div>
              {betaListing?.mode === "PUBLIC" || signer ?
                <div className="min-w-0"><span className="text-muted-foreground">Signing certificate (SHA-256)</span>
                  <div className="mt-1 break-all font-mono text-xs">{signer ? `Verified: ${signer}` : "Not verified"}</div></div>
                : <div><span className="text-muted-foreground">Signature marker</span><div className="mt-1 font-semibold">{release.buildAsset?.hasApkSignature ? "Detected" : "Not detected"}</div></div>}
            </div>
            <div className="rounded-[1.3rem] bg-muted/70 p-4 whitespace-pre-wrap leading-7 text-muted-foreground">{release.changelog}</div>
            <details className="min-w-0 rounded-[1.3rem] border border-border bg-card p-4">
              <summary className="cursor-pointer font-semibold">Technical APK details</summary>
              <div className="mt-4 grid min-w-0 gap-3 text-muted-foreground">
                <div>Android package: <span className="break-all font-mono text-foreground">{release.project.androidPackageName ?? "Unknown"}</span></div>
                <div>SDK range: min {release.minSdk ?? "?"} / target {release.targetSdk ?? "?"}</div>
                <div>SHA-256: <span className="break-all font-mono text-foreground">{release.buildAsset?.sha256Checksum ?? "Pending"}</span></div>
              </div>
            </details>
          </CardContent>
        </Card>

        {!betaListing && <AccessPolicySummary
          description="Policy-driven rules evaluated server-side before view, download, and feedback access."
          policy={release.accessPolicy}
        />}
      </div>

      {!betaListing && <details className="mt-6 rounded-[1.75rem] border border-border bg-card p-5">
        <summary className="cursor-pointer font-semibold">Change who can access this release</summary>
        <Card className="mt-4 border-0 shadow-none">
        <CardHeader><CardTitle>Edit access policy</CardTitle><CardDescription>Allowlist entries require a linked wallet. SGT verification checks that wallet, not the phone currently being used.</CardDescription></CardHeader>
        <CardContent>
            <ReleasePolicyEditor
              releaseId={release.id}
              projectSlug={release.project.slug}
              groups={release.project.testerGroups.map((group) => ({ id: group.id, name: group.name }))}
              defaults={{
                requireInviteAcceptance: release.accessPolicy?.requireInviteAcceptance,
                testerGroupId: release.accessPolicy?.testerGroupId,
                requireLinkedWallet: release.accessPolicy?.requireLinkedWallet,
                requireSolanaMobile: release.accessPolicy?.requireSolanaMobile,
                requireVerifiedSeeker: release.accessPolicy?.requireVerifiedSeeker,
                allowPreviousReleases: release.accessPolicy?.allowPreviousReleases,
                walletAllowlist: release.accessPolicy?.walletEntries.map((entry) => entry.address).join("\n"),
              }}
            />
        </CardContent>
        </Card>
      </details>}

      <div className="mt-6 grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
        <Card className="rounded-[1.75rem]">
          <CardHeader>
            <CardTitle>Beta analytics</CardTitle>
            <CardDescription>Who opened this version, requested a download, and shared feedback.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm text-foreground">
            {(betaListing || release._count.enrollments > 0) && <div>Enrolled testers: {release._count.enrollments}</div>}
            {(!betaListing || betaListing.privateGrantsUntil) && <>
              <div>Unique testers: {uniqueTesters}</div>
              <div>Links for this version: {release.inviteLinks.length}</div>
              <div>Invite claims: {analytics.claims}</div>
              <div>Waiting for access: {analytics.pendingClaims}</div>
              <div>Places granted (not revoked): {analytics.grantedPlaces}</div>
              <div>Revoked claims: {analytics.revokedClaims}</div>
              <div>Invite places used: {analytics.occupiedPlaces}</div>
            </>}
            <div>Account viewers: {analytics.viewers.accounts}</div>
            <div>Guest viewers: {analytics.viewers.guests}</div>
            <div>Download links issued: {release.downloadEvents.length}</div>
            <div>Unique downloaders: {analytics.downloaders.total} ({analytics.downloaders.accounts} email / wallet; {analytics.downloaders.guests} guest)</div>
            <div>Feedback reports: {release.feedbackReports.length}</div>
            <details className="text-xs leading-6 text-muted-foreground">
              <summary className="cursor-pointer font-medium text-foreground">How these numbers work</summary>
              <p className="mt-2">The same email or wallet account counts once for this version, including recovered guest activity. Guests are browser identities, not unique people. Events without an account are excluded from unique counts. Download links issued include repeat requests, not confirmed downloads or installs.</p>
              {!betaListing && <p className="mt-2">Unique testers include non-revoked grants and accepted personal retests, counted once per identity. Retests do not consume invite places. Claims include this version, app-wide invitations and granted invitations allowing access to earlier builds. App-wide places are shared across versions. Revoked places still consume capacity; closing a link does not revoke an existing place. Wallet, group and SGT requirements are checked again before downloading.</p>}
            </details>
          </CardContent>
        </Card>
        <Card className="rounded-[1.75rem]">
          <CardHeader>
            <CardTitle>Feedback reports</CardTitle>
            <CardDescription><Link className="font-semibold text-brand hover:underline" href={`/builder/feedback?app=${encodeURIComponent(slug)}`}>Review and reply in Feedback</Link></CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {release.feedbackReports.length ? (
              release.feedbackReports.map((report) => (
                <div key={report.id} className="rounded-[1.3rem] border border-border bg-card p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 break-words font-semibold">{report.title}</div>
                    <Badge variant={report.severity === "CRITICAL" ? "danger" : report.severity === "HIGH" ? "brand" : "neutral"}>
                      {report.severity === "NONE" ? report.type : report.severity}
                    </Badge>
                  </div>
                  <div className="mt-2 text-xs uppercase tracking-[0.18em] text-muted-foreground">{report.user.name}</div>
                  <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-7 text-muted-foreground">{report.description}</p>
                </div>
              ))
            ) : (
              <div className="rounded-[1.3rem] border border-dashed border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
                No feedback yet for this release.
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6 rounded-[1.75rem] border-danger/30">
        <CardHeader><CardTitle>Release lifecycle</CardTitle><CardDescription>Archived releases stop appearing to testers. Trashed releases become inaccessible immediately and are purged from R2 after seven days.</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <form action={setReleaseArchivedAction}><input type="hidden" name="releaseId" value={release.id} /><input type="hidden" name="projectSlug" value={release.project.slug} /><input type="hidden" name="archive" value={String(release.status !== "ARCHIVED")} /><PendingSubmitButton variant="secondary" idleLabel={release.status === "ARCHIVED" ? "Republish release" : "Archive release"} pendingLabel="Updating..." /></form>
          <form action={trashReleaseAction}><input type="hidden" name="releaseId" value={release.id} /><input type="hidden" name="projectSlug" value={release.project.slug} /><PendingSubmitButton variant="danger" idleLabel="Move release to trash" pendingLabel="Moving to trash..." /></form>
        </CardContent>
      </Card>
    </DashboardFrame>
  );
}
