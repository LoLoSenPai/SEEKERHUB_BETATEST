import { notFound } from "next/navigation";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { BuilderJourney } from "@/src/components/layout/builder-journey";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/src/components/ui/card";
import { FieldLabel } from "@/src/components/ui/field-help";
import { Input } from "@/src/components/ui/input";
import { PendingSubmitButton } from "@/src/components/ui/pending-submit-button";
import { Textarea } from "@/src/components/ui/textarea";
import {
  createTesterGroupAction,
  deleteTesterGroupAction,
  reactivateTesterAccessAction,
  removeGroupMemberAction,
  revokeTesterAccessAction,
  updateTesterGroupAction,
} from "@/src/features/groups/actions";
import { RevokedMembers } from "@/src/features/groups/revoked-members";
import { getProjectForOwner } from "@/src/features/projects/queries";
import { requireBuilderSession } from "@/src/lib/session";

export default async function GroupsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const session = await requireBuilderSession();
  const project = await getProjectForOwner(slug, session.user.id, { includeRevokedMemberships: true });

  if (!project) {
    notFound();
  }

  const activeProjectUsers = new Set(project.testerAccesses.filter((access) => !access.revokedAt).map((access) => access.userId));
  const groups = project.testerGroups.map((group) => {
    const members = group.memberships.filter((member) => member.projectId === project.id);
    const active = members.filter((member) => !member.revokedAt);
    const revoked = members.filter((member) => member.revokedAt).map((member) => ({
      id: member.id, email: member.user.email, projectActive: activeProjectUsers.has(member.userId),
    }));
    return { group, active, revoked };
  });

  return (
    <DashboardFrame
      kind="builder"
      currentPath="/builder"
      title={`${project.name} tester groups`}
      subtitle="Build reusable cohorts such as internal QA, creators, or community testers."
      identityLabel={session.user.email}
    >
      <BuilderJourney
        projectSlug={project.slug}
        current="test"
        releaseCount={project.releases.length}
        inviteCount={project.inviteLinks.length}
        downloadCount={project.releases.reduce((total, release) => total + release._count.downloadEvents, 0)}
      />
      <div className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
        <Card className="rounded-[1.75rem]">
          <CardHeader>
            <CardTitle>Create tester group</CardTitle>
            <CardDescription>Create a group, select it on a release, then create an invite using that same group.</CardDescription>
          </CardHeader>
          <CardContent>
            <form action={createTesterGroupAction} className="grid gap-5">
              <input type="hidden" name="projectId" value={project.id} />
              <input type="hidden" name="projectSlug" value={project.slug} />
              <div className="grid gap-2">
                <FieldLabel htmlFor="name" helpTitle="Group name" help="Use a stable cohort name such as Internal QA or Community Alpha. Testers do not need to enter it themselves.">Name</FieldLabel>
                <Input id="name" name="name" placeholder="Core QA" required />
              </div>
              <div className="grid gap-2">
                <FieldLabel htmlFor="description" helpTitle="Group purpose" help="Optional internal note explaining who belongs in this cohort and what they should test.">Description</FieldLabel>
                <Textarea id="description" name="description" placeholder="Who belongs to this cohort?" />
              </div>
              <PendingSubmitButton idleLabel="Create group" pendingLabel="Creating group..." />
            </form>
          </CardContent>
        </Card>

        <Card className="rounded-[1.75rem]">
          <CardHeader>
            <CardTitle>Existing groups</CardTitle>
            <CardDescription>
              Removing someone blocks this group and its invite links, including future links. Other access stays active. Used places are not returned.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {groups.length ? (
              groups.map(({ group, active, revoked }) => (
                <div key={group.id} className="rounded-[1.4rem] border border-border bg-card p-4">
                  <form action={updateTesterGroupAction} className="grid gap-3">
                    <input type="hidden" name="groupId" value={group.id} />
                    <input type="hidden" name="projectSlug" value={project.slug} />
                    <Input name="name" defaultValue={group.name} aria-label={`${group.name} name`} required />
                    <Textarea name="description" defaultValue={group.description ?? ""} aria-label={`${group.name} description`} />
                    <PendingSubmitButton variant="secondary" idleLabel="Save group" pendingLabel="Saving..." />
                  </form>
                  <div className="mt-4 border-t border-border pt-4">
                    <div className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">Active testers</div>
                    <div className="mt-3 grid gap-2">
                      {active.length ? active.map((membership) => (
                        <div key={membership.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/60 px-3 py-2 text-sm">
                          <span className="min-w-0 break-all">{membership.user.email}</span>
                          <form action={removeGroupMemberAction}>
                            <input type="hidden" name="membershipId" value={membership.id} />
                            <PendingSubmitButton variant="secondary" size="sm" idleLabel="Remove from group" pendingLabel="Removing..." />
                          </form>
                        </div>
                      )) : <div className="text-sm text-muted-foreground">No granted testers in this group.</div>}
                    </div>
                  </div>
                  <RevokedMembers groupName={group.name} members={revoked} />
                  <form action={deleteTesterGroupAction} className="mt-4">
                    <input type="hidden" name="groupId" value={group.id} />
                    <input type="hidden" name="projectSlug" value={project.slug} />
                    <PendingSubmitButton variant="danger" size="sm" idleLabel="Delete unused group" pendingLabel="Deleting..." />
                  </form>
                </div>
              ))
            ) : (
              <div className="rounded-[1.3rem] border border-dashed border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
                No tester groups yet.
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card id="project-access" className="mt-6 rounded-[1.75rem]">
        <CardHeader>
          <CardTitle>Project tester access</CardTitle>
          <CardDescription>
            Revoking project access blocks all releases, groups and invitations for this app. Reactivate the project first, then allow a new invitation in each revoked group separately.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {project.testerAccesses.length ? project.testerAccesses.map((access) => (
            <div key={access.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[1.2rem] border border-border bg-card p-4">
              <div className="min-w-0">
                <div className="break-all font-medium text-foreground">{access.user.email}</div>
                <div className="mt-1 text-xs text-muted-foreground">{access.revokedAt ? "Project access revoked" : "Project active. Group restrictions still apply."}</div>
              </div>
              <form action={access.revokedAt ? reactivateTesterAccessAction : revokeTesterAccessAction} className="flex min-w-0 flex-wrap items-center gap-3">
                <input type="hidden" name="projectId" value={project.id} />
                <input type="hidden" name="userId" value={access.userId} />
                {access.revokedAt ? (
                  <label className="flex max-w-xs cursor-pointer items-start gap-2 text-sm text-foreground">
                    <input type="checkbox" className="mt-1 shrink-0" name="confirmProjectReactivation" value="reactivate" required />
                    Lift the project block only. Revoked groups and previous invitations stay blocked.
                  </label>
                ) : (
                  <label className="flex max-w-xs cursor-pointer items-start gap-2 text-sm text-foreground">
                    <input type="checkbox" className="mt-1 shrink-0" name="confirmProjectRevocation" value="revoke" required />
                    Block this tester across the entire app, not just one group.
                  </label>
                )}
                <PendingSubmitButton
                  variant={access.revokedAt ? "secondary" : "danger"}
                  size="sm"
                  idleLabel={access.revokedAt ? "Reactivate project access" : "Revoke project access"}
                  pendingLabel={access.revokedAt ? "Reactivating..." : "Revoking..."}
                />
              </form>
            </div>
          )) : (
            <div className="rounded-[1.3rem] border border-dashed border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
              No tester has claimed access to this project yet.
            </div>
          )}
        </CardContent>
      </Card>
    </DashboardFrame>
  );
}
