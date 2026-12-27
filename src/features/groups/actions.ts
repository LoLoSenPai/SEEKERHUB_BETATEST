"use server";

import { revalidatePath } from "next/cache";
import { withAccessTransaction } from "@/src/lib/access-transaction";
import { prisma } from "@/src/lib/db";
import { requireBuilderSession } from "@/src/lib/session";
import { testerDisplaySelect } from "@/src/lib/tester-identity";
import { getProjectTesterLabel } from "@/src/lib/tester-identity.server";

export async function createTesterGroupAction(formData: FormData) {
  const session = await requireBuilderSession();
  const projectId = String(formData.get("projectId"));
  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const projectSlug = String(formData.get("projectSlug"));

  if (!name) {
    throw new Error("Group name is required.");
  }

  const project = await prisma.appProject.findFirst({
    where: { id: projectId, deletedAt: null },
    select: { ownerId: true },
  });

  if (!project || project.ownerId !== session.user.id) {
    throw new Error("Project not found.");
  }

  await prisma.testerGroup.create({
    data: {
      projectId,
      name,
      description: description || null,
    },
  });

  revalidatePath(`/builder/apps/${projectSlug}/groups`);
}

export async function updateTesterGroupAction(formData: FormData) {
  const session = await requireBuilderSession();
  const groupId = String(formData.get("groupId"));
  const projectSlug = String(formData.get("projectSlug"));
  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  if (!name) throw new Error("Group name is required.");
  const group = await prisma.testerGroup.findFirst({
    where: { id: groupId, project: { ownerId: session.user.id, deletedAt: null } },
  });
  if (!group) throw new Error("Tester group not found.");
  await prisma.testerGroup.update({ where: { id: group.id }, data: { name, description: description || null } });
  revalidatePath(`/builder/apps/${projectSlug}/groups`);
}

export async function deleteTesterGroupAction(formData: FormData) {
  const session = await requireBuilderSession();
  const groupId = String(formData.get("groupId"));
  const projectSlug = String(formData.get("projectSlug"));
  const group = await prisma.testerGroup.findFirst({
    where: { id: groupId, project: { ownerId: session.user.id, deletedAt: null } },
    include: { _count: { select: { accessPolicies: true, inviteLinks: true, memberships: true } } },
  });
  if (!group) throw new Error("Tester group not found.");
  if (group._count.accessPolicies || group._count.inviteLinks || group._count.memberships) {
    throw new Error("Remove this group from releases, invites, and memberships before deleting it.");
  }
  await prisma.testerGroup.delete({ where: { id: group.id } });
  revalidatePath(`/builder/apps/${projectSlug}/groups`);
}

export async function removeGroupMemberAction(formData: FormData) {
  const session = await requireBuilderSession();
  if (formData.get("confirmGroupRemoval") !== "remove") {
    throw new Error("Confirm removal from this group first.");
  }
  const membershipId = String(formData.get("membershipId") ?? "");
  const slug = await withAccessTransaction(async (tx) => {
    const membership = await tx.testerMembership.findFirst({
      where: { id: membershipId, revokedAt: null, project: { ownerId: session.user.id, deletedAt: null } },
      select: {
        projectId: true, testerGroupId: true, userId: true,
        project: { select: { slug: true } }, testerGroup: { select: { projectId: true } },
      },
    });
    if (!membership?.testerGroupId || membership.testerGroup?.projectId !== membership.projectId) {
      throw new Error("Active group membership not found.");
    }
    const { projectId, testerGroupId, userId } = membership;
    const revokedAt = new Date();
    // Keep the membership as a denial for future links. Never clear grantedAt.
    await tx.testerMembership.update({ where: { id: membershipId }, data: { revokedAt } });
    await tx.inviteClaim.updateMany({
      where: { userId, revokedAt: null, inviteLink: { projectId, testerGroupId } },
      data: { revokedAt },
    });
    await tx.auditLog.create({
      data: { actorUserId: session.user.id, action: "tester.group_removed", targetType: "TesterMembership",
        targetId: membershipId, metadataJson: { projectId, testerGroupId, userId } },
    });
    return membership.project.slug;
  });
  revalidatePath(`/builder/apps/${slug}/groups`);
}

export type GroupInviteState = { error: string } | { testerLabel: string } | null;

export async function allowGroupInviteAction(
  _previous: GroupInviteState,
  formData: FormData,
): Promise<GroupInviteState> {
  const session = await requireBuilderSession();
  if (formData.get("confirmGroupInvite") !== "allow") {
    return { error: "Confirm that this tester can use a new group invitation." };
  }
  const membershipId = String(formData.get("membershipId") ?? "");
  const result = await withAccessTransaction(async (tx) => {
    const membership = await tx.testerMembership.findFirst({
      where: { id: membershipId, revokedAt: { not: null }, project: { ownerId: session.user.id, deletedAt: null } },
      select: {
        projectId: true, testerGroupId: true, userId: true, revokedAt: true, inviteLinkId: true,
        project: { select: { slug: true } }, testerGroup: { select: { projectId: true } },
        user: { select: testerDisplaySelect },
      },
    });
    if (!membership?.testerGroupId || !membership.revokedAt || membership.testerGroup?.projectId !== membership.projectId) {
      return { error: "Revoked group membership not found. Refresh the page and try again." };
    }
    const { projectId, testerGroupId, userId, revokedAt } = membership;
    const access = await tx.testerAccess.findFirst({
      where: { projectId, userId, revokedAt: null },
      select: { id: true },
    });
    if (!access) return { error: "Reactivate project access first." };

    // Close any leftover claims (including pending ones) without releasing occupied places.
    await tx.inviteClaim.updateMany({
      where: { userId, revokedAt: null, inviteLink: { projectId, testerGroupId } },
      data: { revokedAt: new Date() },
    });
    // Clearing revokedAt would grant access. Only a new eligible claim may create membership.
    await tx.testerMembership.delete({ where: { id: membershipId, projectId, testerGroupId, userId, revokedAt } });
    await tx.auditLog.create({
      data: {
        actorUserId: session.user.id, action: "tester.group_invite_allowed", targetType: "TesterMembership",
        targetId: membershipId,
        metadataJson: { projectId, testerGroupId, userId, revokedAt: revokedAt.toISOString(), inviteLinkId: membership.inviteLinkId },
      },
    });
    const { slug } = membership.project;
    return { slug, testerLabel: getProjectTesterLabel(slug, membership.user) };
  });
  if (result.error !== undefined) return { error: result.error };
  revalidatePath(`/builder/apps/${result.slug}/groups`);
  return { testerLabel: result.testerLabel };
}

export async function revokeTesterAccessAction(formData: FormData) {
  const session = await requireBuilderSession();
  if (formData.get("confirmProjectRevocation") !== "revoke") {
    throw new Error("Confirm project-wide revocation first.");
  }
  const projectId = String(formData.get("projectId"));
  const userId = String(formData.get("userId"));
  const slug = await withAccessTransaction(async (tx) => {
    const access = await tx.testerAccess.findFirst({
      where: { projectId, userId, revokedAt: null, project: { ownerId: session.user.id, deletedAt: null } },
      select: { id: true, project: { select: { slug: true } } },
    });
    if (!access) throw new Error("Active project access not found.");
    const revokedAt = new Date();
    await tx.testerAccess.update({ where: { id: access.id }, data: { revokedAt } });
    await tx.testerMembership.updateMany({ where: { projectId, userId, revokedAt: null }, data: { revokedAt } });
    await tx.inviteClaim.updateMany({ where: { userId, revokedAt: null, inviteLink: { projectId } }, data: { revokedAt } });
    await tx.auditLog.create({
      data: { actorUserId: session.user.id, action: "tester.revoked", targetType: "User", targetId: userId, metadataJson: { projectId } },
    });
    return access.project.slug;
  });
  revalidatePath(`/builder/apps/${slug}/groups`);
}

export async function reactivateTesterAccessAction(formData: FormData) {
  const session = await requireBuilderSession();
  if (formData.get("confirmProjectReactivation") !== "reactivate") {
    throw new Error("Confirm project reactivation first.");
  }
  const projectId = String(formData.get("projectId"));
  const userId = String(formData.get("userId"));
  const slug = await withAccessTransaction(async (tx) => {
    const access = await tx.testerAccess.findFirst({
      where: { projectId, userId, revokedAt: { not: null }, project: { ownerId: session.user.id, deletedAt: null } },
      select: { id: true, project: { select: { slug: true } } },
    });
    if (!access) throw new Error("Revoked project access not found.");
    await tx.testerAccess.update({ where: { id: access.id }, data: { revokedAt: null } });
    await tx.auditLog.create({
      data: { actorUserId: session.user.id, action: "tester.reactivated", targetType: "User", targetId: userId, metadataJson: { projectId } },
    });
    return access.project.slug;
  });
  revalidatePath(`/builder/apps/${slug}/groups`);
}
