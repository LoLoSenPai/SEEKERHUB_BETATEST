import { notFound } from "next/navigation";
import { LockKeyhole, Plus, UsersRound } from "lucide-react";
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
import { AccessRow } from "@/src/features/groups/access-row";
import { getProjectTesterLabel } from "@/src/lib/tester-identity.server";
import { getProjectTesters } from "@/src/features/projects/queries";
import { getWorkspaceSession } from "@/src/features/projects/workspace";

export default async function GroupsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const session = await getWorkspaceSession();
  const project = await getProjectTesters(slug, session.user.id);

  if (!project) {
    notFound();
  }

  const activeProjectUsers = new Set(project.testerAccesses.filter((access) => !access.revokedAt).map((access) => access.userId));
  const groups = project.testerGroups.map((group) => {
    const members = group.memberships.filter((member) => member.projectId === project.id);
    const active = members.filter((member) => !member.revokedAt).map((member) => ({
      id: member.id, label: getProjectTesterLabel(project.slug, member.user),
    }));
    const revoked = members.filter((member) => member.revokedAt).map((member) => ({
      id: member.id, label: getProjectTesterLabel(project.slug, member.user), projectActive: activeProjectUsers.has(member.userId),
    }));
    return { group, active, revoked };
  });

  return (
      <div className="@container">
        <p className="mb-6 text-sm text-muted-foreground">
          Guest codes match feedback for this app only. <a href="#project-access" className="font-semibold text-foreground underline underline-offset-4">Manage app access</a>
        </p>
        <div className="grid gap-8 @4xl:grid-cols-[1.15fr_1fr]">
          <section aria-labelledby="groups-heading" className="min-w-0">
            <h2 id="groups-heading" className="flex items-center gap-3 text-2xl font-bold">
              <UsersRound aria-hidden="true" className="text-brand" />Groups
            </h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Removing a tester blocks this group and its current and future invite links. Other access stays active. Used places are not returned.
            </p>
            <details open={!groups.length} className="my-5 rounded-xl border border-border">
              <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 font-semibold">
                <Plus aria-hidden="true" size={18} />New group
              </summary>
              <form action={createTesterGroupAction} className="grid gap-4 p-4 pt-1">
                <input type="hidden" name="projectId" value={project.id} />
                <input type="hidden" name="projectSlug" value={project.slug} />
                <div className="grid gap-2">
                  <FieldLabel htmlFor="name" helpTitle="Group name" help="Choose the same group on a build and its invite link.">Name</FieldLabel>
                  <Input id="name" name="name" placeholder="Core QA" required />
                </div>
                <div className="grid gap-2">
                  <FieldLabel htmlFor="description" helpTitle="Group purpose" help="An internal note about who belongs in this group.">Description (optional)</FieldLabel>
                  <Textarea id="description" name="description" placeholder="What should this group test?" />
                </div>
                <PendingSubmitButton idleLabel="Create group" pendingLabel="Creating..." />
              </form>
            </details>
            {groups.length ? groups.map(({ group, active, revoked }) => (
              <article key={group.id} className="mb-5 min-w-0 rounded-xl border border-border bg-card p-4 sm:p-5">
                <h3 className="border-l-4 border-brand pl-3 text-xl font-bold [overflow-wrap:anywhere]">{group.name}</h3>
                {group.description && <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground [overflow-wrap:anywhere]">{group.description}</p>}
                <details className="text-sm">
                  <summary className="w-fit cursor-pointer py-3 font-semibold">Edit group</summary>
                  <form action={updateTesterGroupAction} className="grid gap-3 pb-3">
                    <input type="hidden" name="groupId" value={group.id} />
                    <input type="hidden" name="projectSlug" value={project.slug} />
                    <Input name="name" defaultValue={group.name} aria-label={`${group.name} name`} required />
                    <Textarea name="description" defaultValue={group.description ?? ""} aria-label={`${group.name} description`} />
                    <PendingSubmitButton variant="secondary" idleLabel="Save group" pendingLabel="Saving..." />
                  </form>
                  {!active.length && !revoked.length && (
                    <form action={deleteTesterGroupAction} className="grid gap-3 pb-3">
                      <input type="hidden" name="groupId" value={group.id} />
                      <input type="hidden" name="projectSlug" value={project.slug} />
                      <label className="flex items-start gap-2 [overflow-wrap:anywhere]">
                        <input type="checkbox" className="mt-1 shrink-0 accent-brand" required />
                        Delete {group.name} permanently. Only groups without builds or invites can be deleted.
                      </label>
                      <PendingSubmitButton variant="danger" idleLabel="Delete unused group" pendingLabel="Deleting..." />
                    </form>
                  )}
                </details>
                <h4 className="mb-2 mt-3 text-sm font-semibold">Active testers ({active.length})</h4>
                {active.length ? active.map(member => (
                  <AccessRow key={member.id} action={removeGroupMemberAction} label={member.label}
                    button="Remove from group" pendingLabel="Removing..."
                    confirmation={{ name: "confirmGroupRemoval", value: "remove",
                      text: `Block access to ${group.name} only. Other groups and app access are unchanged.` }}>
                    <input type="hidden" name="membershipId" value={member.id} />
                  </AccessRow>
                )) : <p className="text-sm text-muted-foreground">No active testers in this group.</p>}
                <RevokedMembers groupName={group.name} members={revoked} />
              </article>
            )) : <p className="text-sm text-muted-foreground">No groups yet. Choose the same group on a build and its invite link.</p>}
          </section>

          <section id="project-access" aria-labelledby="access-heading"
            className="min-w-0 scroll-mt-24 border-t border-border pt-6 @4xl:border-l @4xl:border-t-0 @4xl:pl-8 @4xl:pt-0">
            <h2 id="access-heading" className="flex items-center gap-3 text-2xl font-bold">
              <LockKeyhole aria-hidden="true" className="text-brand" />App access
            </h2>
            <p className="mb-5 mt-2 text-sm leading-6 text-muted-foreground">
              Blocking a tester here applies to every build, group and invite for this app. Unblocking does not restore group access or previous invitations.
            </p>
            {project.testerAccesses.length ? project.testerAccesses.map(access => (
              <AccessRow key={access.id + Boolean(access.revokedAt)} label={getProjectTesterLabel(project.slug, access.user)}
                status={access.revokedAt ? "Blocked for this app" : "Not blocked at app level"}
                action={access.revokedAt ? reactivateTesterAccessAction : revokeTesterAccessAction}
                danger={!access.revokedAt}
                button={access.revokedAt ? "Unblock app access" : "Block entire app"}
                pendingLabel={access.revokedAt ? "Unblocking..." : "Blocking..."}
                confirmation={access.revokedAt ? {
                  name: "confirmProjectReactivation", value: "reactivate",
                  text: "Lift the app block only. Allow a new invite separately for each removed group.",
                } : {
                  name: "confirmProjectRevocation", value: "revoke",
                  text: `Block all access to ${project.name}, including every group and invite link.`,
                }}>
                <input type="hidden" name="projectId" value={project.id} />
                <input type="hidden" name="userId" value={access.userId} />
              </AccessRow>
            )) : <p className="border-t border-border pt-4 text-sm text-muted-foreground">No tester has claimed access yet.</p>}
          </section>
        </div>
      </div>
  );
}
