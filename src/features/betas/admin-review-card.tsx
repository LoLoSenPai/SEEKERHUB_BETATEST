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

export function AdminReviewCard({ listing, report, media, active }: ReviewItem) {
  const { id, release, mode, review, featured, updatedAt } = listing;
  const { project, buildAsset: apk } = release;
  const { owner, betaSuspendedAt, approvedSignerSha256 } = project;
  const deleted = Boolean(release.deletedAt || project.deletedAt);
  const taken = release._count.enrollments;
  const seats = availability(listing, taken);
  const enrollment = seats === "open" && (!active || betaSuspendedAt || review !== "APPROVED")
    ? "not accepting testers" : seats;
  const publicBuild = mode === "PUBLIC" && !betaSuspendedAt && !listing.withdrawnAt;
  const open = publicBuild && active && seats === "open";
  const signerMismatch = approvedSignerSha256 && approvedSignerSha256 !== apk?.signerSha256;
  const actions: ReviewAction[] = [];
  if (report) actions.push("resolve");
  if (publicBuild && review === "PENDING") {
    if (active && (open || taken > 0 || listing.reapprovalRequired) && apk?.signerSha256 && apk.androidDebugCertificate === false && project.androidPackageName && !signerMismatch) actions.push("approve");
    actions.push("reject");
  }
  if (publicBuild && review === "APPROVED") {
    if (featured) actions.push("unfeature");
    else if (open) actions.push("feature");
  }
  if (!betaSuspendedAt) actions.push("suspend");
  else if (review === "SUSPENDED") actions.push("restore");

  return <article aria-label={listing.name} data-listing-id={id} data-report-id={report?.id}
    className="grid min-w-0 gap-4 rounded-3xl border border-border bg-card p-4 text-sm [overflow-wrap:anywhere] sm:p-5">
    <header className="flex flex-wrap items-center gap-3">
      <AppIcon name={listing.name} media={media} className="size-14" />
      <div className="min-w-0 flex-1">
        <h2 className="text-xl font-bold">{listing.name}</h2>
        <p className="text-muted-foreground">v{release.versionName} ({release.versionCode}) · {categories[listing.category]} · {mode === "PUBLIC" ? "Public" : "Unlisted"}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 font-semibold">
        {deleted ? <span>Deleted</span> : release.status !== "PUBLISHED" && <span>{release.status}</span>}
        {listing.withdrawnAt && <span>Withdrawn</span>}
        {featured && <span>Featured</span>}
        {betaSuspendedAt && <span className="text-danger">Project suspended</span>}
        <span className="rounded-lg bg-brand-soft px-3 py-1 text-xs text-brand">{review}</span>
      </div>
    </header>
    {report ? <section className="rounded-xl border-l-4 border-danger bg-muted p-3">
      <h3 className="font-bold">Report: {report.reason}</h3>
      <p className="my-1 whitespace-pre-wrap">{report.details}</p>
      <span className="text-xs text-muted-foreground">{timestamp(report.createdAt)}</span>
    </section> : listing._count.reports > 0 && <Link href="/admin/betas?view=reports" prefetch={false}
      className="w-fit font-semibold text-danger underline">Unresolved reports: {listing._count.reports}</Link>}
    <div className={styles.columns}>
      <section className={styles.panel} aria-label="Submitted content">
        <dl>
          <dt>Declared publisher</dt><dd className="font-semibold">{listing.publisherName}</dd>
          <dt>Testing focus</dt><dd>{listing.testingFocus}</dd>
          {listing.description && <><dt>Description</dt><dd>{listing.description}</dd></>}
        </dl>
        {media.some(item => item.kind === "BANNER") && <AppBanner media={media} className={styles.banner} />}
        <AppScreenshots media={media} />
        {media.length < listing.mediaIds.length && <p className="text-danger">Some submitted images are no longer available.</p>}
      </section>
      <section className={styles.panel} aria-label="Admin checks">
        <dl>
          <dt>Verified account email · Admin only</dt>
          <dd className="font-semibold">{owner.emailVerified ? owner.email : "Not verified"}</dd>
          <dt>Package</dt><dd><code>{project.androidPackageName ?? "Unavailable"}</code></dd>
          <dt>Signing certificate (SHA-256)</dt>
          <dd><code>{apk?.signerSha256 ?? "Unavailable"}</code>
            {apk?.androidDebugCertificate ? <p className="text-danger">Android Debug certificate. Request a release-signed build.</p> :
              apk?.androidDebugCertificate == null && publicBuild && review === "PENDING" ? <p>Ask the builder to recheck this APK via Change visibility before approval.</p> :
              !approvedSignerSha256 && publicBuild && review === "PENDING" && <p>First approval locks this package to this signing key, even for private updates. Check the release certificate first.</p>}
            {signerMismatch && <p className="text-danger">Does not match the approved certificate.</p>}</dd>
          <dt>APK checksum (SHA-256)</dt><dd><code>{apk?.sha256Checksum ?? "Unavailable"}</code></dd>
          <dt>Access requirements</dt><dd>{gates(listing)}{release.minSdk && ` · Android SDK ${release.minSdk}+`}</dd>
          <dt>Enrollment</dt>
          <dd>{listing.maxSeats === null ? `${taken} enrolled · Unlimited places` : `${taken} / ${listing.maxSeats} ${listing.maxSeats === 1 ? "place" : "places"} filled`}
            {" · "}{enrollment}{!listing.closedAt && listing.closesAt && <> · Deadline: {timestamp(listing.closesAt)}</>}</dd>
        </dl>
        <div className="flex flex-wrap items-center gap-3">
          {!deleted && apk?.validatedAt && <a className={buttonVariants({ variant: "secondary", size: "sm" })}
            href={`/api/admin/betas/${id}/apk`} download>Inspect APK</a>}
          {open && review === "APPROVED" && <Link href={`/beta/${id}`} prefetch={false}
            className="font-semibold text-brand underline">Open public test page</Link>}
        </div>
        {!deleted && apk?.validatedAt && <p className="text-xs text-muted-foreground">
          Untrusted APK ({formatBytes(apk.fileSizeBytes)}). Inspect only in an isolated environment.
        </p>}
      </section>
    </div>
    {listing.reviewNote && <div className="rounded-xl bg-muted p-3">
      <strong>Review note</strong><p className="whitespace-pre-wrap">{listing.reviewNote}</p>
    </div>}
    <AdminControls key={updatedAt.toISOString() + actions.join(":")} id={id} actions={actions}
      updatedAt={updatedAt.toISOString()} reportId={report?.id} />
  </article>;
}
