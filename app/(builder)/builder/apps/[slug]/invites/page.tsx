import { format } from "date-fns";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { LinkProgress } from "@/src/components/layout/link-progress";
import { Badge } from "@/src/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/src/components/ui/card";
import { FieldLabel } from "@/src/components/ui/field-help";
import { Input } from "@/src/components/ui/input";
import { PendingSubmitButton } from "@/src/components/ui/pending-submit-button";
import { InviteScope } from "@/src/features/invites/invite-scope";
import { ShareControls } from "@/src/features/invites/share-controls";
import { InviteExpiryField } from "@/src/features/invites/invite-expiry-field";
import { createInviteLinkAction, revokeInviteLinkAction } from "@/src/features/invites/actions";
import { getProjectInvitations } from "@/src/features/projects/queries";
import { inviteStatus, inviteUrl } from "@/src/features/invites/share";
import { getWorkspaceSession } from "@/src/features/projects/workspace";

export default async function InvitesPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ created?: string; error?: string; releaseId?: string; unavailable?: string }>;
}) {
  const { slug } = await params;
  const { created, error, releaseId, unavailable: missingBuild } = await searchParams;
  const session = await getWorkspaceSession();
  const project = await getProjectInvitations(slug, session.user.id);

  if (!project) {
    notFound();
  }
  const requested = project.releases.find(release => release.id === releaseId);
  if (releaseId !== undefined && !requested) {
    // Drop the stale selection from every tab without silently targeting another APK.
    redirect(`/builder/apps/${project.slug}/invites?unavailable=1`);
  }
  const publishedReleases = project.releases.filter((release) => release.status === "PUBLISHED" && !release.betaListing);
  const selectedRelease = publishedReleases.find((release) => release.id === releaseId);
  const unavailable = missingBuild === "1" || (requested && !selectedRelease);

  const now = new Date();
  const inviteLinks = project.inviteLinks.map((invite) => {
    const state = inviteStatus(invite, publishedReleases, now);
    const status = project.betaSuspendedAt && state === "active" ? "paused" : state;
    return {
      ...invite,
      acceptedClaims: invite.inviteClaims.length,
      grantedSeats: invite._count.inviteClaims,
      isRevoked: status === "revoked",
      status,
      shareUrl: status === "active" ? inviteUrl(invite) : null,
    };
  });
  const generated = created ? inviteLinks.find((invite) => invite.id === created && invite.shareUrl) : null;

  return (
    <>
      <h2 className="mb-5 text-2xl font-bold">Invite links</h2>
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <Card className="rounded-2xl">
          <CardHeader>
            <CardTitle>Create invite link</CardTitle>
            <CardDescription>Only eligible testers use a place. Closing the link stops new claims, not existing access.</CardDescription>
          </CardHeader>
          <CardContent className="mt-4 space-y-5">
            {generated?.shareUrl ? (
              <div id="new-invite" className="scroll-mt-24 space-y-3 rounded-xl bg-brand-soft p-4 text-sm">
                <div className="break-words font-semibold">New invite ready: {generated.label}</div>
                <ShareControls url={generated.shareUrl} />
              </div>
            ) : null}
            {error ? (
              <div className="rounded-xl bg-warm px-4 py-3 text-sm text-warm-foreground">
                <div className="font-semibold">Invite not created</div>
                <div className="mt-1">{error}</div>
              </div>
            ) : null}
            {project.betaSuspendedAt ? <p role="status">Distribution is paused. You can still revoke old links, but you cannot create or share invitations.</p> :
              unavailable ? <div className="grid gap-3">
              <p role="status">{requested ? <>Build <strong>{requested.versionName}</strong> {requested.betaListing
                ? "uses a beta listing. Manage its link from Builds." : "is not published."}</>
                : "This build is unavailable."} Only published private builds accept invitations.</p>
              {requested && <Link className="font-semibold text-brand underline underline-offset-4" href={`/builder/apps/${project.slug}/releases/${requested.id}`}>View build {requested.versionName}</Link>}
              {publishedReleases.length > 0 && <>
                <p className="font-semibold text-foreground">Choose a private build to invite testers:</p>
                {publishedReleases.map(release => <Link key={release.id} className="inline-flex items-center gap-2 font-semibold text-brand hover:underline"
                  href={`/builder/apps/${project.slug}/invites?releaseId=${release.id}`}>
                  {release.versionName} (#{release.versionCode}) <LinkProgress label={release.versionName} />
                </Link>)}
              </>}
            </div> : publishedReleases.length ? <form action={createInviteLinkAction} className="grid gap-5">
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
              <Link className="font-semibold text-brand underline" href={`/builder/apps/${project.slug}`}>View builds</Link>
            </p>}
          </CardContent>
        </Card>

        <Card className="rounded-2xl">
          <CardHeader>
            <CardTitle>Existing invite links</CardTitle>
            <CardDescription>Copy active links again at any time, review granted places, or revoke future claims.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {inviteLinks.length ? (
              inviteLinks.map((invite) => (
                <div key={invite.id} className="rounded-xl border border-border bg-card p-4">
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
                    {generated?.id === invite.id ? (
                      <a href="#new-invite" className="text-sm font-semibold text-brand underline">Go to new invite sharing options</a>
                    ) : invite.shareUrl ? (
                      <ShareControls url={invite.shareUrl} />
                    ) : (
                      <div className="text-sm text-muted-foreground">
                        {invite.status === "active" ? "The original link cannot be recovered. Create a new invitation." :
                          invite.status === "no matching build" ? "No published build matches this link and group." : "This link is closed to new testers."}
                      </div>
                    )}
                  </div>
                  <div className="mt-3 grid gap-2 text-sm text-muted-foreground">
                    <div>{invite.acceptedClaims} {invite.acceptedClaims === 1 ? "claim" : "claims"}</div>
                    <div>{invite.grantedSeats} {invite.grantedSeats === 1 ? "place" : "places"} granted</div>
                    <div>Tester limit: {invite.maxUses ?? "Unlimited"}</div>
                    <div>Expires: {invite.expiresAt ? format(invite.expiresAt, "PPP p") : "Never"}</div>
                    {invite.revokedAt ? <div>Revoked: {format(invite.revokedAt, "PPP p")}</div> : null}
                  </div>
                  <div className="mt-4">
                    <form action={revokeInviteLinkAction}>
                      {releaseId && <input type="hidden" name="selectedReleaseId" value={releaseId} />}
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
    </>
  );
}
