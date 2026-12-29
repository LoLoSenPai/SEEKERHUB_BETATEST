import Link from "next/link";
import { buttonVariants } from "@/src/components/ui/button";
import { AppBanner, AppIcon, AppScreenshots } from "@/src/features/project-media/app-media";
import { formatBytes } from "@/src/lib/utils";
import { AdminControls, type ReviewAction } from "./admin-controls";
import type { ReviewItem } from "./admin-queries";
import { categories } from "./catalog";
import { availability } from "./policy";
import styles from "./admin-review.module.css";

function timestamp(date: Date) {
  return <time dateTime={date.toISOString()}>{date.toISOString().slice(0, 16).replace("T", " ")} UTC</time>;
}

function gates(listing: ReviewItem["listing"]) {
  const policy = listing.release.accessPolicy;
  if (!policy) return "Policy unavailable";
  const requirements = [
    policy.requireVerifiedSeeker && "Verified Seeker (SGT)",
    policy.requireLinkedWallet && "Linked wallet",
    policy.requireSolanaMobile && "Solana Mobile",
    policy.requireInviteAcceptance && !listing.privateGrantsUntil && "Invite",
    policy.testerGroupId && "Tester group",
    policy._count.walletEntries > 0 && "Wallet allowlist",
  ];
  return requirements.filter(Boolean).join(" + ") || "Android · No wallet needed";
}

type CardProps = Omit<ReviewItem, "listing" | "isUpdate" | "profileChanged"> & {
  listing: ReviewItem["listing"] & { changesRequested?: boolean };
  isUpdate?: boolean;
  profileChanged?: boolean;
};

export function AdminReviewCard({ listing, report, media, active, isUpdate = false, profileChanged }: CardProps) {
  const { id, release, mode, review, featured, updatedAt, mediaIds } = listing;
  const { project, buildAsset: apk } = release;
  const { owner, betaSuspendedAt, approvedSignerSha256 } = project;
  const deleted = Boolean(release.deletedAt || project.deletedAt);
  const taken = release._count.enrollments;
  const seats = availability(listing, taken);
  const enrollment = seats === "open" && (!active || betaSuspendedAt || (!isUpdate && review !== "APPROVED"))
    ? "not accepting testers" : seats;
  const publicBuild = mode === "PUBLIC" && !betaSuspendedAt && !listing.withdrawnAt;
  const open = publicBuild && active && seats === "open";
  const pending = publicBuild && review === "PENDING";
  const signerMismatch = approvedSignerSha256 && approvedSignerSha256 !== apk?.signerSha256;
  const submitted = media.filter(item => mediaIds.includes(item.id));
  const missing = mediaIds.filter(id => !submitted.some(item => item.id === id)).length;
  const status = review === "REJECTED" && listing.changesRequested ? "Changes requested" : review;
  const actions: ReviewAction[] = [];
  if (report) actions.push("resolve");
  if (pending) {
    if (active && (isUpdate || open || taken > 0 || listing.reapprovalRequired) && apk?.signerSha256 &&
      apk.androidDebugCertificate === false && project.androidPackageName && !signerMismatch) actions.push("approve");
    actions.push("requestChanges", "reject");
  }
  if (publicBuild && review === "APPROVED") {
    if (featured) actions.push("unfeature");
    else if (open) actions.push("feature");
  }
  if (!betaSuspendedAt) actions.push("suspend");
  else if (review === "SUSPENDED") actions.push("restore");

  return <article aria-label={listing.name} data-listing-id={id} data-report-id={report?.id} className={styles.card}>
    <header className={styles.meta}>
      <span className={styles.status}>{status}</span>
      {isUpdate && <strong>Listing update</strong>}
      {deleted ? <span>Deleted</span> : release.status !== "PUBLISHED" && <span>{release.status}</span>}
      {listing.withdrawnAt && <span>Withdrawn</span>}
      {featured && <span>Featured</span>}
      {betaSuspendedAt && <span className="text-danger">Project suspended</span>}
      {timestamp(updatedAt)}
    </header>
    {report ? <section className={styles.warning}>
      <strong>Report: {report.reason}</strong>
      <p className="my-1 whitespace-pre-wrap">{report.details}</p>
      <span className="text-xs text-muted-foreground">{timestamp(report.createdAt)}</span>
    </section> : listing._count.reports > 0 && <Link href="/admin/betas?view=reports" prefetch={false}
      className="w-fit font-semibold text-danger underline">Unresolved reports: {listing._count.reports}</Link>}
    {isUpdate && pending && <p className={styles.notice}>
      <strong>Proposed update.</strong> Approval replaces the public listing. Requesting changes or rejecting keeps the current listing live.
    </p>}
    {profileChanged && <p className={styles.warning}>
      <strong>Project profile differs.</strong> The name, description or images have changed. This preview shows only the submitted version.
    </p>}
    <AdminControls key={updatedAt.toISOString() + isUpdate + actions.join(":")} id={id} actions={actions}
      updatedAt={updatedAt.toISOString()} reportId={report?.id} isUpdate={isUpdate}
      mediaCount={submitted.length} missingMedia={missing > 0}>
      <div className={styles.columns}>
        <section className={styles.preview} aria-label="Submitted content">
          <div className={styles.eyebrow}>{isUpdate ? "Proposed listing" : mode === "PUBLIC" ? "Public preview" : "Tester preview"}</div>
          <div className={styles.identity}>
            <AppIcon name={listing.name} media={submitted} className={styles.icon} />
            <div className="min-w-0">
              <p>{categories[listing.category]} · {mode === "PUBLIC" ? "Public beta" : "Unlisted beta"}</p>
              <h2>{listing.name}</h2>
              <p>by <strong>{listing.publisherName}</strong></p>
            </div>
          </div>
          {submitted.some(item => item.kind === "BANNER") && <AppBanner media={submitted} className={styles.banner} />}
          {!mediaIds.length && <p className={styles.noMedia}>No images submitted. No icon, banner or screenshots.</p>}
          {missing > 0 && <p className={styles.warning}>
            <strong>Missing submitted images: {missing} of {mediaIds.length}.</strong>
            {pending && " Approval blocked. Ask the builder to resubmit the images."}
          </p>}
          <div className={styles.facts}>
            <span>APK · v{release.versionName}{apk && " · " + formatBytes(apk.fileSizeBytes)}</span>
            <span>{gates(listing)}</span>
            <span>{listing.maxSeats === null ? `${taken} enrolled · Unlimited places` : `${taken} / ${listing.maxSeats} ${listing.maxSeats === 1 ? "place" : "places"} filled`}
              {" · "}{enrollment}</span>
            {!listing.closedAt && listing.closesAt && <span>Closes {timestamp(listing.closesAt)}</span>}
          </div>
          <div className={styles.copy}>
            <h3>What to test</h3>
            <p>{listing.testingFocus}</p>
          </div>
          {listing.description && <div className={styles.copy}>
            <h3>About this app</h3>
            <p>{listing.description}</p>
          </div>}
          <AppScreenshots media={submitted} loading="eager" />
          {open && review === "APPROVED" && <Link href={`/beta/${id}`} prefetch={false}
            className="w-fit font-semibold text-brand underline">Open public test page</Link>}
        </section>

        <section className={styles.panel} aria-label="Admin checks">
          <div className={styles.eyebrow}>Admin only</div>
          <h3>Check manually</h3>
          <ul className={styles.checklist}>
            <li><strong>Publisher identity.</strong> Do the app name, publisher, account and package fit together?</li>
            <li><strong>Misleading content.</strong> Look for impersonation, false claims or images unrelated to the app.</li>
            <li><strong>Useful test.</strong> Can testers tell what to try and what feedback to give?</li>
          </ul>

          <h3>System checks</h3>
          <dl className={styles.checks}>
            <dt>Signature</dt>
            <dd>{!apk?.signerSha256 ? "Unavailable" : apk.androidDebugCertificate ? "Android Debug certificate" :
              signerMismatch ? "Certificate mismatch" : apk.androidDebugCertificate == null ? "Recheck required" :
              approvedSignerSha256 ? "Matches approved certificate" : "Signed · No approved key yet"}</dd>
            <dt>Package</dt><dd><code>{project.androidPackageName ?? "Unavailable"}</code></dd>
            <dt>Account</dt><dd>{owner.emailVerified ? <>Verified email<br />{owner.email}</> : "Email not verified"}</dd>
            <dt>Media</dt>
            <dd>{missing ? <strong className="text-danger">{missing} missing{pending && " · Approval blocked"}</strong> :
              mediaIds.length ? `${mediaIds.length} available` : "None submitted"}</dd>
          </dl>
          <p className="text-muted-foreground">These checks do not verify publisher identity or guarantee APK safety.</p>
          {pending && !actions.includes("approve") && <p className={styles.warning}>
            <strong>Approval blocked.</strong>{" "}
            {apk?.androidDebugCertificate ? "Request a release-signed build." :
              signerMismatch ? "The signing key does not match the approved certificate." :
              !apk?.signerSha256 || apk.androidDebugCertificate == null ? "Ask the builder to recheck this APK via Change visibility." :
              !project.androidPackageName ? "The Android package is missing." : "This release is not eligible for approval."}
          </p>}
          {pending && !approvedSignerSha256 && actions.includes("approve") && <p className={styles.notice}>
            First approval locks this package to this signing key, even for private updates. Check the certificate first.
          </p>}
          <details className={styles.details}>
            <summary>Technical details &amp; APK</summary>
            <dl>
              <dt>Version code</dt><dd>{release.versionCode}</dd>
              {release.minSdk != null && <><dt>Minimum Android SDK</dt><dd>{release.minSdk}</dd></>}
              <dt>Signing certificate (SHA-256)</dt><dd><code>{apk?.signerSha256 ?? "Unavailable"}</code></dd>
              <dt>APK checksum (SHA-256)</dt><dd><code>{apk?.sha256Checksum ?? "Unavailable"}</code></dd>
            </dl>
            {!deleted && apk?.validatedAt && <>
              <p className="my-3 text-muted-foreground">Untrusted APK. Inspect only in an isolated environment.</p>
              <a className={buttonVariants({ variant: "secondary", size: "sm" })}
                href={`/api/admin/betas/${id}/apk`} download>Inspect APK</a>
            </>}
          </details>
          {listing.reviewNote && <div className={styles.notice}>
            <strong>Review note</strong><p className="whitespace-pre-wrap">{listing.reviewNote}</p>
          </div>}
        </section>
      </div>
    </AdminControls>
  </article>;
}
