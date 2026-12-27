import Link from "next/link";
import type { AccessPolicy, BetaListing } from "@prisma/client";
import { Badge } from "@/src/components/ui/badge";
import { betaSharing, betaStatus, type BetaShareRelease, type ShareListing } from "@/src/features/invites/share";
import { ShareControls } from "@/src/features/invites/share-controls";
import { betaAudiences, betaCategories } from "@/src/features/releases/release-wizard";
import { PublisherControls } from "./publisher-controls";

const labels = {
  open: "Open", full: "Full", closed: "Closed", expired: "Expired", suspended: "Suspended",
  disabled: "Distribution disabled", pending: "Pending admin review", rejected: "Rejected",
  inactive: "Inactive build", unavailable: "Unavailable", certificate: "Signing certificate required",
};

function ListingStatus({ listing, status, taken }: {
  listing: ShareListing & { changesRequested?: boolean }; status: keyof typeof labels; taken: number;
}) {
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    <Badge variant="brand">{listing.mode === "PUBLIC" ? "Public" : "Unlisted"}</Badge>
    <strong>{status === "rejected" && listing.changesRequested ? "Changes requested" : labels[status]}</strong>
    <span className="text-muted-foreground">{listing.maxSeats === null
      ? `${taken} enrolled · Unlimited places` : `${taken} / ${listing.maxSeats} ${listing.maxSeats === 1 ? "place" : "places"} filled`}</span>
  </div>;
}

export function PublisherSummary({ listing, taken, suspendedAt, href }: {
  listing: ShareListing; taken: number; suspendedAt: Date | null; href: string;
}) {
  return <div className="flex flex-wrap items-center justify-between gap-3">
    <ListingStatus listing={listing} taken={taken} status={betaStatus(listing, taken, suspendedAt)} />
    <Link href={href} className="text-sm font-bold text-brand hover:underline">Manage beta</Link>
  </div>;
}

export type ListingProfile = Pick<BetaListing, "name" | "description" | "mediaIds">;
type ListingFieldsSnapshot = Pick<BetaListing, "publisherName" | "category" | "testingFocus" | "reviewNote">;
type ListingRevision = ListingProfile & ListingFieldsSnapshot & {
  status: "PENDING" | "CHANGES_REQUESTED" | "REJECTED";
};
const revisionLabels = {
  PENDING: "Update pending review", CHANGES_REQUESTED: "Changes requested for your update", REJECTED: "Update rejected",
};

type PublisherRelease = BetaShareRelease & {
  id: string;
  project: { slug: string };
  betaListing: ListingFieldsSnapshot & Pick<BetaListing, "name" | "updatedAt"> & Partial<ListingProfile> & {
    changesRequested?: boolean;
    reapprovalRequired?: boolean;
    revision?: ListingRevision | null;
  } | null;
  accessPolicy: Pick<AccessPolicy, "requireVerifiedSeeker" | "requireLinkedWallet"> | null;
};

function profileChanges(profile: ListingProfile, submitted: Partial<ListingProfile>) {
  const changes = [];
  if (profile.name !== submitted.name) changes.push("name");
  if (submitted.description !== undefined && profile.description !== submitted.description) changes.push("description");
  // The workspace groups by media kind, while submissions use position order.
  const ids = submitted.mediaIds;
  if (ids && (ids.length !== profile.mediaIds.length || profile.mediaIds.some(id => !ids.includes(id)))) changes.push("images");
  return changes.join(", ");
}

export function PublisherListing({ release, profile }: { release: PublisherRelease; profile?: ListingProfile }) {
  const { betaListing: listing, accessPolicy: policy } = release;
  const sharing = betaSharing(release);
  if (!listing || !sharing) return null;
  const isPublic = listing.mode === "PUBLIC";
  const approved = listing.review === "APPROVED";
  const canEdit = isPublic && !listing.withdrawnAt && (
    sharing.status === "pending" || sharing.status === "rejected" ||
    (approved && !listing.reapprovalRequired && ["open", "full", "closed", "expired"].includes(sharing.status))
  );
  const revision = approved && isPublic ? listing.revision : null;
  const submitted = revision ?? listing;
  const changes = canEdit && profile && profileChanges(profile, submitted);
  const enrollment = sharing.action === "resubmit" ? null : sharing.action;
  const updatedAt = listing.updatedAt.toISOString();
  const audience = policy?.requireVerifiedSeeker ? "seeker" : policy?.requireLinkedWallet ? "wallet" : "android";
  return <section className="min-w-0 space-y-4 rounded-2xl border border-border bg-card p-5 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="break-words text-lg font-bold">{listing.name}</h2>
      <ListingStatus listing={listing} status={sharing.status} taken={release._count.enrollments} />
    </div>
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="min-w-0"><dt className="text-muted-foreground">Publisher</dt><dd className="break-words font-semibold">{listing.publisherName}</dd></div>
      <div><dt className="text-muted-foreground">Audience</dt><dd>{policy ? betaAudiences[audience] : "Unavailable"}</dd></div>
      <div><dt className="text-muted-foreground">Enrollment deadline</dt><dd>{listing.closesAt
        ? <time dateTime={listing.closesAt.toISOString()}>{listing.closesAt.toISOString().slice(0, 16).replace("T", " ")} UTC</time> : "No expiry"}</dd></div>
      <div><dt className="text-muted-foreground">{isPublic ? "Explore" : "Discovery"}</dt>
        <dd>{isPublic ? `${betaCategories[listing.category]} · ${listing.changesRequested ? "changes requested" : listing.review.toLowerCase()}` : "Link only, not in Explore"}</dd>
      </div>
      <div className="sm:col-span-2 lg:col-span-4"><dt className="text-muted-foreground">Testing focus</dt>
        <dd className="break-words whitespace-pre-wrap">{listing.testingFocus}</dd>
      </div>
    </dl>
    {!revision && listing.reviewNote && <div className="rounded-xl bg-muted p-3"><strong>Review note</strong>
      <p className="break-words whitespace-pre-wrap">{listing.reviewNote}</p></div>}
    {sharing.url && <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl bg-brand-soft p-3">
      <a href={sharing.url} className="min-w-0 flex-[1_1_16rem] break-all font-mono text-xs text-brand underline">{sharing.url}</a>
      <ShareControls url={sharing.url} beta={isPublic ? "public" : "unlisted"} />
    </div>}
    {sharing.status === "expired" && <p>Publish a new version to accept more testers.</p>}
    {release.status === "PUBLISHED" && <p className="text-muted-foreground">Closing enrollment does not affect enrolled testers. Archive this release to stop their access.</p>}
    {canEdit && <div className="space-y-2 rounded-xl bg-muted p-3 leading-5 [overflow-wrap:anywhere]">
      {revision && <div role="status">
        <strong>{revisionLabels[revision.status]}</strong>
        {revision.reviewNote && <p className="whitespace-pre-wrap">{revision.reviewNote}</p>}
      </div>}
      <p>{approved
        ? sharing.status === "open"
          ? "Your approved listing stays online until the update is approved."
          : "Your approved listing stays in place. Updating it won't reopen enrollment or add places."
        : "Your listing will appear in Explore only after approval."} No new APK is needed.</p>
      {changes && <p><strong>Profile changes since your last submission:</strong> {changes}. The next submission will use the current profile.</p>}
      {profile?.mediaIds.length === 0 && <p><strong>No images in the app profile.</strong> The next submission will have no images.</p>}
      <p><Link href={`/builder/apps/${release.project.slug}/profile?releaseId=${encodeURIComponent(release.id)}`}
        className="font-semibold text-brand underline">Edit app name, description and images</Link>, then return here to submit the listing.</p>
    </div>}
    {(canEdit || enrollment) && <PublisherControls key={canEdit ? JSON.stringify([updatedAt, revision?.status, profile]) : updatedAt}
      id={listing.id} updatedAt={updatedAt} enrollment={enrollment}
      editor={canEdit ? {
        approved, rejected: listing.review === "REJECTED",
        initialDetails: { publisherName: submitted.publisherName, category: submitted.category, testingFocus: submitted.testingFocus },
      } : undefined}>
      {profile && canEdit && <div className="space-y-1 text-sm leading-5 [overflow-wrap:anywhere]">
        <h3 className="font-semibold">From your app profile</h3>
        <p>{profile.name} · {profile.mediaIds.length} {profile.mediaIds.length === 1 ? "image" : "images"}</p>
        <p className="max-h-32 overflow-auto whitespace-pre-wrap text-muted-foreground">{profile.description || "No description"}</p>
      </div>}
    </PublisherControls>}
  </section>;
}
