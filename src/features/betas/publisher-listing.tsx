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
  listing: ShareListing; status: keyof typeof labels; taken: number;
}) {
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    <Badge variant="brand">{listing.mode === "PUBLIC" ? "Public" : "Unlisted"}</Badge>
    <strong>{labels[status]}</strong>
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

type PublisherRelease = BetaShareRelease & {
  id: string;
  project: { slug: string };
  betaListing: Pick<BetaListing, "publisherName" | "name" | "category" | "testingFocus" | "reviewNote" | "updatedAt"> | null;
  accessPolicy: Pick<AccessPolicy, "requireVerifiedSeeker" | "requireLinkedWallet"> | null;
};

export function PublisherListing({ release }: { release: PublisherRelease }) {
  const { betaListing: listing, accessPolicy: policy } = release;
  const sharing = betaSharing(release);
  if (!listing || !sharing) return null;
  const isPublic = listing.mode === "PUBLIC";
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
        <dd>{isPublic ? `${betaCategories[listing.category]} · ${listing.review.toLowerCase()}` : "Link only, not in Explore"}</dd>
      </div>
      <div className="sm:col-span-2 lg:col-span-4"><dt className="text-muted-foreground">Testing focus</dt>
        <dd className="break-words whitespace-pre-wrap">{listing.testingFocus}</dd>
      </div>
    </dl>
    {listing.reviewNote && <div className="rounded-xl bg-muted p-3"><strong>Review note</strong>
      <p className="break-words whitespace-pre-wrap">{listing.reviewNote}</p></div>}
    {sharing.url && <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl bg-brand-soft p-3">
      <a href={sharing.url} className="min-w-0 flex-[1_1_16rem] break-all font-mono text-xs text-brand underline">{sharing.url}</a>
      <ShareControls url={sharing.url} beta={isPublic ? "public" : "unlisted"} />
    </div>}
    {sharing.action === "resubmit" && <Link href={`/builder/apps/${release.project.slug}/profile?releaseId=${encodeURIComponent(release.id)}`}
      className="inline-block font-semibold text-brand underline">Edit app details and images</Link>}
    {sharing.status === "expired" && <p>Publish a new version to accept more testers.</p>}
    {release.status === "PUBLISHED" && <p className="text-muted-foreground">Closing enrollment does not affect enrolled testers. Archive this release to stop their access.</p>}
    {sharing.action && <PublisherControls key={listing.updatedAt.toISOString()} id={listing.id}
      initialDetails={{ publisherName: listing.publisherName, category: listing.category, testingFocus: listing.testingFocus }}
      updatedAt={listing.updatedAt.toISOString()} action={sharing.action} />}
  </section>;
}
