import Link from "next/link";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { Decision } from "@/src/features/ai/controls";
import { actions } from "@/src/features/ai/permissions";
import { loadReview } from "@/src/features/ai/proposals";
import { AppBanner, AppIcon, AppScreenshots } from "@/src/features/project-media/app-media";
import { getProjectMedia } from "@/src/features/project-media/queries";
import { AppError } from "@/src/lib/errors";
import { requireBuilderSession } from "@/src/lib/session";

export default async function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { user } = await requireBuilderSession();
  const { id } = await params;
  const proposal = await loadReview(id, user.id).catch(error => {
    if (error instanceof AppError) return null;
    throw error;
  });
  const title = proposal ? actions[proposal.tool] : "Request unavailable";
  const publication = proposal?.review.publication;
  const beta = publication?.input.invitation.beta;
  const media = proposal && publication && "projectId" in proposal.data && publication.mediaIds.length
    ? (await getProjectMedia(proposal.data.projectId)).filter(item => publication.mediaIds.includes(item.id)) : [];
  const consent = proposal?.tool === "prepare_upload"
    ? "Allow this file once. Return to your assistant to finish the upload before this approval expires."
    : beta?.mode === "PUBLIC"
    ? "I agree to submit this profile and its images for moderation. After approval, anyone can discover the beta in Explore and eligible testers can join without an invite. First approval locks the APK signing key."
    : beta ? "Anyone with the unlisted link can view this listing. Eligible testers can join without an invitation."
    : publication ? "I confirm the audience for this build, including any wider access than before." : "";
  return <DashboardFrame kind="builder" currentPath="/builder/ai" title={title}
    subtitle={proposal ? `Requested by ${proposal.name}. Check the details before confirming.` : "It may have expired, changed, or already been handled. Nothing to approve here."}>
    <Link href="/builder/ai" className="font-semibold text-brand underline underline-offset-4">Back to connections</Link>
    {proposal && <section className="mt-5 grid max-w-3xl min-w-0 gap-5 rounded-xl border border-border bg-card p-5 sm:p-7">
      <p className="text-sm text-muted-foreground">Expires {proposal.expiresAt.toISOString().slice(0, 16).replace("T", " ")} UTC. Only confirm actions you requested.</p>
      <dl className="min-w-0 divide-y divide-border">
        {Object.entries(proposal.review.fields).map(([field, value]) => <div key={field}
          className="grid gap-1 py-3 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]">
          <dt className="font-medium text-muted-foreground">{field}</dt><dd className="whitespace-pre-wrap [overflow-wrap:anywhere]"><bdi>{value}</bdi></dd>
        </div>)}
      </dl>
      {media.some(m => m.kind === "ICON") && <AppIcon media={media} name={proposal.review.fields.App} />}
      {media.some(m => m.kind === "BANNER") && <AppBanner media={media} />}
      <AppScreenshots media={media} />
      <Decision actionId={id} fingerprint={proposal.fingerprint} consent={consent} />
    </section>}
  </DashboardFrame>;
}
