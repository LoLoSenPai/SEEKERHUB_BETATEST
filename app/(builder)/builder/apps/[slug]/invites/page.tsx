import { format } from "date-fns";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { BuilderJourney } from "@/src/components/layout/builder-journey";
import { Badge } from "@/src/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/src/components/ui/card";
import { FieldLabel } from "@/src/components/ui/field-help";
import { Input } from "@/src/components/ui/input";
import { PendingSubmitButton } from "@/src/components/ui/pending-submit-button";
import { InviteScope } from "@/src/features/invites/invite-scope";
import { ShareControls } from "@/src/features/invites/share-controls";
import { InviteExpiryField } from "@/src/features/invites/invite-expiry-field";
import { createInviteLinkAction, revokeInviteLinkAction } from "@/src/features/invites/actions";
import { getProjectForOwner } from "@/src/features/projects/queries";
import { inviteStatus, inviteUrl } from "@/src/features/invites/share";
import { requireBuilderSession } from "@/src/lib/session";

export default async function InvitesPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ created?: string; error?: string; releaseId?: string }>;
}) {
  const { slug } = await params;
  const { created, error, releaseId } = await searchParams;
  const session = await requireBuilderSession();
  const project = await getProjectForOwner(slug, session.user.id);

  if (!project) {
    notFound();
  }
  const requested = project.releases.find(release => release.id === releaseId);
  if (requested?.betaListing) redirect(`/builder/apps/${project.slug}/releases/${requested.id}`);
  const publishedReleases = project.releases.filter((release) => release.status === "PUBLISHED" && !release.betaListing);
  const selectedRelease = publishedReleases.find((release) => release.id === releaseId);

  const now = new Date();
  const inviteLinks = project.inviteLinks.map((invite) => {
    const status = inviteStatus(invite, publishedReleases, now);
    return {
      ...invite,
      acceptedClaims: invite.inviteClaims.length,
      grantedSeats: invite._count.inviteClaims,
      isRevoked: status === "revoked",
      status,
      shareUrl: status === "active" ? inviteUrl(invite) : null,
    };
  });
  const generatedLink = created ? inviteLinks.find((invite) => invite.id === created)?.shareUrl ?? null : null;

  return (
    <DashboardFrame
      kind="builder"
      currentPath="/builder"
      title={`${project.name} invite links`}
      subtitle="Invite links only apply to eligible private releases. Manage public and unlisted betas from their build pages."
      identityLabel={session.user.email}
    >
      <BuilderJourney
        projectSlug={project.slug}
        current="invite"
        releaseCount={project.releases.length}
        inviteCount={project.inviteLinks.length}
        downloadCount={project.releases.reduce((total, release) => total + release._count.downloadEvents, 0)}
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <Card className="rounded-[1.75rem]">
          <CardHeader>
            <CardTitle>Create invite link</CardTitle>
            <CardDescription>Only eligible testers use a place. Closing the link stops new claims, not existing access.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {generatedLink ? (
              <div className="rounded-[1.4rem] bg-emerald-50 p-4 text-sm text-emerald-800">
                <div className="font-semibold">New invite ready</div>
                <div className="mt-2 break-all font-mono text-xs">{generatedLink}</div>
              </div>
            ) : null}
            {error ? (
              <div className="rounded-[1.4rem] bg-rose-50 px-4 py-3 text-sm text-rose-700">
                <div className="font-semibold">Invite not created</div>
                <div className="mt-1">{error}</div>
              </div>
            ) : null}
            {publishedReleases.length ? <form action={createInviteLinkAction} className="grid gap-5">
              <input type="hidden" name="projectId" value={project.id} />
              <input type="hidden" name="projectSlug" value={project.slug} />
              <div className="grid gap-2">
                <FieldLabel htmlFor="label" helpTitle="Internal label" help="Only builders see this name. Use it to recognize where the link was shared.">Internal label</FieldLabel>
                <Input id="label" name="label" placeholder="Core QA wave" required />
              </div>
              <InviteScope
                key={selectedRelease?.id ?? "latest"}
                initialId={selectedRelease?.id ?? publishedReleases[0]?.id ?? ""}
                releases={publishedReleases.map(release => ({
                  id: release.id,
                  label: `${release.versionName} (${release.versionCode})`,
                  groupId: release.accessPolicy?.testerGroupId ?? null,
                  includesOlder: Boolean(release.accessPolicy?.allowPreviousReleases),
                }))}
                groups={project.testerGroups.map(({ id, name }) => ({ id, name }))}
              />
              <div className="grid gap-5 lg:grid-cols-2">
                <div className="grid gap-2">
                  <FieldLabel
                    htmlFor="maxUses"
                    helpTitle="Tester limit"
                    help="Counts eligible tester identities that receive access, not raw link opens. Guest sessions are browser-based; require an email, wallet, or SGT when the limit must map to a durable identity. Leave empty for no limit."
                  >
                    Tester limit
                  </FieldLabel>
                  <Input id="maxUses" name="maxUses" type="number" min={1} placeholder="10" />
                </div>
                <InviteExpiryField />
              </div>
              <PendingSubmitButton idleLabel="Create share link" pendingLabel="Creating share link..." />
            </form> : <p className="text-sm text-muted-foreground">No published private builds.{" "}
              <Link className="font-semibold text-brand underline" href={`/builder/apps/${project.slug}#releases`}>View builds</Link>
            </p>}
          </CardContent>
        </Card>

        <Card className="rounded-[1.75rem]">
          <CardHeader>
            <CardTitle>Existing invite links</CardTitle>
            <CardDescription>Copy active links again at any time, review granted places, or revoke future claims.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {inviteLinks.length ? (
              inviteLinks.map((invite) => (
                <div key={invite.id} className="rounded-[1.4rem] border border-border bg-card p-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="min-w-0 break-words text-lg font-semibold">{invite.label}</div>
                    <Badge variant="brand">{invite.release?.versionName ?? "Project-wide"}</Badge>
                    <Badge>{invite.testerGroup?.name ?? "No group"}</Badge>
                    <Badge
                      variant={
                        invite.status === "active"
                          ? "success"
                          : invite.status === "revoked"
                            ? "danger"
                            : "neutral"
                      }
                    >
                      {invite.status}
                    </Badge>
                  </div>
                  <div className="mt-4 rounded-[1rem] border border-border/70 bg-muted/40 p-3">
                    {invite.shareUrl ? (
                      <div className="flex min-w-0 flex-col gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">Share URL</div>
                          <div className="mt-1 break-all font-mono text-xs text-foreground">{invite.shareUrl}</div>
                        </div>
                        <ShareControls url={invite.shareUrl} />
                      </div>
                    ) : (
                      <div className="text-sm text-muted-foreground">
                        {invite.status === "active" ? "The original link cannot be recovered. Create a new invitation." :
                          invite.status === "no matching build" ? "No published build matches this link and group." : "This link is closed to new testers."}
                      </div>
                    )}
                  </div>
                  <div className="mt-3 grid gap-2 text-sm text-muted-foreground">
                    <div>{invite.acceptedClaims} tester sessions claimed this link</div>
                    <div>{invite.grantedSeats} eligible testers granted access</div>
                    <div>Tester limit: {invite.maxUses ?? "Unlimited"}</div>
                    <div>Expires: {invite.expiresAt ? format(invite.expiresAt, "PPP p") : "Never"}</div>
                    {invite.revokedAt ? <div>Revoked: {format(invite.revokedAt, "PPP p")}</div> : null}
                  </div>
                  <div className="mt-4">
                    <form action={revokeInviteLinkAction}>
                      <input type="hidden" name="inviteId" value={invite.id} />
                      <input type="hidden" name="projectSlug" value={project.slug} />
                      <PendingSubmitButton
                        variant="secondary"
                        idleLabel={invite.isRevoked ? "Invite revoked" : "Revoke invite"}
                        pendingLabel="Revoking..."
                        disabled={invite.isRevoked}
                      />
                    </form>
                  </div>
                </div>
              ))
            ) : (
              <div className="rounded-[1.3rem] border border-dashed border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
                No invite links yet.
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </DashboardFrame>
  );
}
