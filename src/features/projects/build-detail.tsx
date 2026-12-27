import Link from "next/link";
import { format } from "date-fns";
import { Archive, ChevronDown, Globe, Link2, LockKeyhole } from "lucide-react";
import { LinkProgress } from "@/src/components/layout/link-progress";
import { PendingSubmitButton } from "@/src/components/ui/pending-submit-button";
import { openBetasEnabled, visibilityRevision } from "@/src/features/betas/policy";
import { ChangeVisibility } from "@/src/features/betas/change-visibility";
import { PublisherListing, type ListingProfile } from "@/src/features/betas/publisher-listing";
import { betaSharing, releaseSharing, signerFingerprint } from "@/src/features/invites/share";
import { ReleaseSharing } from "@/src/features/invites/release-sharing";
import { setReleaseArchivedAction, trashReleaseAction } from "@/src/features/releases/actions";
import { ReleasePolicyEditor } from "@/src/features/releases/access-policy-fields";
import { parseTestTasks } from "@/src/features/tester/test-tasks";
import { formatBytes } from "@/src/lib/utils";
import { BetaProgressPanel } from "./beta-progress-panel";
import { getReleaseTesterCount } from "./builder-stats";
import type { getReleaseForOwner } from "./queries";
import styles from "./builds.module.css";

export type OwnerBuild = NonNullable<Awaited<ReturnType<typeof getReleaseForOwner>>>;

export function TestNotes({ notes }: { notes: string }) {
  const { parts } = parseTestTasks(notes);
  if (!notes.trim()) return null;
  return <section className="mb-6 space-y-3 xl:space-y-4 xl:text-xl">
    <h3 className="text-xl font-extrabold xl:text-[1.7rem]">What to test</h3>
    {parts.map((part, index) => part.trim() && <p key={index} className="whitespace-pre-wrap leading-6 xl:leading-7">{part.trim()}</p>)}
  </section>;
}

export function AudienceDescription({ release }: { release: OwnerBuild }) {
  const { project, accessPolicy: policy, betaListing } = release;
  if (release.status === "ARCHIVED") return <>Republish this build to restore downloads.</>;
  if (project.betaSuspendedAt || betaListing?.reapprovalRequired) return <>Access is paused pending admin review.</>;
  if (!policy) return <>No access policy is configured.</>;
  const sharing = betaSharing(release);
  const scope = betaListing
    ? sharing?.status === "open"
      ? betaListing.mode === "PUBLIC" ? "Listed in Explore. No invite needed." : "Anyone with the beta link can join. Hidden from Explore."
      : sharing?.status === "pending" ? "Not listed in Explore yet. Waiting for approval." : "Not accepting new testers."
    : policy.requireInviteAcceptance ? "Only invited testers can join."
      : "Eligible testers can sign in with the direct link.";
  return <>
    <p>{scope}</p>
    {policy.testerGroup && <p>Group: {policy.testerGroup.name}.</p>}
    {policy.walletEntries.length > 0 && <p>Only wallets on the allowlist qualify.</p>}
    {policy.requireVerifiedSeeker ? <p>A linked wallet with a verified Seeker Genesis Token is required.</p>
      : !policy.walletEntries.length && <p>{policy.requireLinkedWallet ? "A linked Solana wallet is required." : "No wallet required."}</p>}
  </>;
}

type BuildProps = { release: OwnerBuild; invite?: string; published?: boolean; profile?: ListingProfile };

function BuildAccess({ release, invite, published, profile }: BuildProps) {
  const { project, accessPolicy, previousListing, betaListing } = release;
  const revision = visibilityRevision(release);
  const archived = release.status === "ARCHIVED";
  const Icon = archived ? Archive : !betaListing ? LockKeyhole : betaListing.mode === "PUBLIC" ? Globe : Link2;
  const label = archived ? "Archived" : !betaListing ? "Private" : betaListing.mode === "UNLISTED" ? "Unlisted"
    : betaListing.review === "APPROVED" ? "Public" : betaListing.review === "PENDING" ? "In review" : "Not listed";
  return <>
    <div className={styles.access}>
      <div className="flex items-start gap-3">
        <Icon aria-hidden="true" className="mt-1 size-6 shrink-0 xl:mr-3 xl:size-9" />
        <div className="min-w-0">
          <h3 className="text-xl leading-tight font-extrabold xl:text-[1.7rem]">{label}</h3>
          <div className="mt-1 text-[0.94rem] leading-6 text-muted-foreground xl:text-[1.1875rem] xl:leading-7"><AudienceDescription release={release} /></div>
        </div>
      </div>
      {openBetasEnabled() && release.status === "PUBLISHED" && !project.betaSuspendedAt && !betaListing?.reapprovalRequired && accessPolicy &&
        <ChangeVisibility versionName={release.versionName} key={release.id} releaseId={release.id} projectSlug={project.slug}
            revision={revision} current={betaListing?.mode ?? "PRIVATE"}
            publisherName={previousListing?.publisherName ?? project.publisherName ?? ""}
            category={previousListing?.category ?? ""} testingFocus={previousListing?.testingFocus ?? ""}
            maxSeats={previousListing?.maxSeats ?? null} closesAt={previousListing?.closesAt?.toISOString() ?? null}
            enrolled={release._count.enrollments} requiresWallet={accessPolicy.requireLinkedWallet}
            requiresSgt={accessPolicy.requireVerifiedSeeker}
            needsSigner={!release.buildAsset?.signerSha256 || release.buildAsset.androidDebugCertificate == null}
            androidDebugCertificate={release.buildAsset?.androidDebugCertificate === true}
            restricted={Boolean(accessPolicy.testerGroupId || accessPolicy.walletEntries.length)} />}
    </div>
    {betaListing && !project.betaSuspendedAt && <div className="mt-4"><PublisherListing release={release} profile={profile} /></div>}
    {!betaListing && !archived && !project.betaSuspendedAt && <div className="mt-3">
      <ReleaseSharing sharing={releaseSharing(release, project.inviteLinks, invite)}
        href={`/builder/apps/${project.slug}/invites?releaseId=${release.id}`}
        title={published ? "Your release is published" : "Share this release"} />
    </div>}
  </>;
}

function Disclosure({ title, children }: { title: string; children: React.ReactNode }) {
  return <details className={styles.disclosure}>
    <summary>{title}<ChevronDown size={18} aria-hidden="true" /></summary>
    {children}
  </details>;
}

function TechnicalDetails({ release }: { release: OwnerBuild }) {
  const { buildAsset, project, betaListing } = release;
  const signer = signerFingerprint(buildAsset);
  return <Disclosure title="Technical details">
    <dl className="mb-3 grid gap-3 text-sm text-muted-foreground">
      <div><dt>Android package</dt><dd className="break-all font-mono text-foreground">{project.androidPackageName ?? "Unknown"}</dd></div>
      <div><dt>Version code</dt><dd className="text-foreground">{release.versionCode}</dd></div>
      <div><dt>SDK range</dt><dd className="text-foreground">Min {release.minSdk ?? "?"} / target {release.targetSdk ?? "?"}</dd></div>
      <div><dt>APK SHA-256</dt><dd className="break-all font-mono text-foreground">{buildAsset?.sha256Checksum ?? "Pending"}</dd></div>
      {signer || betaListing?.mode === "PUBLIC" ? <div>
        <dt>Signing certificate (SHA-256)</dt>
        <dd className="break-all font-mono text-foreground">{signer ? `Verified: ${signer}` : "Not verified"}</dd>
      </div> : <div><dt>Signature marker</dt><dd className="text-foreground">{buildAsset?.hasApkSignature ? "Detected" : "Not detected"}</dd></div>}
    </dl>
  </Disclosure>;
}

async function BuildAnalytics({ release }: { release: OwnerBuild }) {
  const { analytics, betaListing } = release;
  const uniqueTesters = await getReleaseTesterCount(release);
  return <Disclosure title="Beta analytics">
    <BetaProgressPanel project={release.project} release={release} />
    <div className="my-4 grid gap-2 text-sm text-muted-foreground">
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
        <div>Feedback reports: {release._count.feedbackReports}</div>
        <details className="text-xs leading-6 text-muted-foreground">
          <summary className="cursor-pointer font-medium text-foreground">How these numbers work</summary>
          <p className="mt-2">The same email or wallet account counts once for this version, including recovered guest activity. Guests are browser identities, not unique people. Events without an account are excluded from unique counts. Download links issued include repeat requests, not confirmed downloads or installs.</p>
          {!betaListing && <p className="mt-2">Unique testers include non-revoked grants and accepted personal retests, counted once per identity. Retests do not consume invite places. Claims include this version, app-wide invitations and granted invitations allowing access to earlier builds. App-wide places are shared across versions. Revoked places still consume capacity; closing a link does not revoke an existing place. Wallet, group and SGT requirements are checked again before downloading.</p>}
        </details>
    </div>
  </Disclosure>;
}

export function BuildDetail({ release, published, invite, profile }: BuildProps) {
  const { project, downloadEvents, _count } = release;
  const feedback = `/builder/feedback?app=${encodeURIComponent(project.slug)}&release=${release.id}`;
  return <>
    <h2 className="text-3xl leading-tight font-extrabold tracking-tight tabular-nums max-[800px]:sr-only xl:text-4xl">Build {release.versionName}</h2>
    <p className="font-medium text-muted-foreground min-[800px]:mt-1.5 xl:text-xl">
      {release.buildAsset ? formatBytes(release.buildAsset.fileSizeBytes) : "No APK"} · {format(release.publishedAt, "MMM d, yyyy")}
    </p>
    <BuildAccess release={release} published={published} invite={invite} profile={profile} />
    <dl className="mt-4 mb-5 grid grid-cols-2 divide-x divide-border border-y border-border py-5 text-sm text-muted-foreground tabular-nums xl:mb-6 xl:py-6 xl:text-lg">
      <div className="flex flex-col-reverse px-3">
        <dt>APK {downloadEvents.length === 1 ? "request" : "requests"}</dt>
        <dd className="text-2xl font-extrabold text-foreground xl:text-[2.25rem] xl:leading-10">{downloadEvents.length}</dd>
      </div>
      <div className="flex flex-col-reverse pl-6">
        <dt><Link href={feedback} className="inline-flex items-center gap-2 hover:underline">feedback {_count.feedbackReports === 1 ? "report" : "reports"}<LinkProgress label="feedback" /></Link></dt>
        <dd className="text-2xl font-extrabold text-foreground xl:text-[2.25rem] xl:leading-10">{_count.feedbackReports}</dd>
      </div>
    </dl>
    <TestNotes notes={release.changelog} />
    {release.feedbackReports.length > 0 && <section className="mb-6">
      <h3 className="text-lg font-bold">Latest feedback</h3>
      <ul className="my-3 space-y-2 text-sm">{release.feedbackReports.map(report =>
        <li key={report.id}>{report.title}</li>)}</ul>
      <Link href={feedback} className="inline-flex items-center gap-2 font-semibold text-brand hover:underline">Review and reply in Feedback <LinkProgress label="feedback" /></Link>
    </section>}
    <TechnicalDetails release={release} />
    {!release.betaListing && <Disclosure title="Change who can access this release">
      <p className="mb-4 text-sm leading-6 text-muted-foreground">A wallet allowlist requires a linked wallet. SGT checks verify a token in that wallet, not the phone in use.</p>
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
    </Disclosure>}
    <BuildAnalytics release={release} />
    <Disclosure title="Manage build">
      <p className="mb-4 text-sm leading-6 text-muted-foreground">Archived builds are unavailable to testers. Items in trash stop working immediately and are deleted after seven days.</p>
      <div className="mb-3 flex flex-wrap gap-3">
        <form action={setReleaseArchivedAction}><input type="hidden" name="releaseId" value={release.id} /><input type="hidden" name="projectSlug" value={release.project.slug} /><input type="hidden" name="archive" value={String(release.status !== "ARCHIVED")} /><PendingSubmitButton variant="secondary" idleLabel={release.status === "ARCHIVED" ? "Republish release" : "Archive release"} pendingLabel="Updating..." /></form>
        <form action={trashReleaseAction}><input type="hidden" name="releaseId" value={release.id} /><input type="hidden" name="projectSlug" value={release.project.slug} /><PendingSubmitButton variant="danger" idleLabel="Move release to trash" pendingLabel="Moving to trash..." /></form>
      </div>
    </Disclosure>
  </>;
}
