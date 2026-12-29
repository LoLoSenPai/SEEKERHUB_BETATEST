"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/src/lib/db";
import { requireBuilderSession } from "@/src/lib/session";
import { AppError } from "@/src/lib/errors";
import { inviteInputSchema } from "@/src/lib/validation";
import { createInvite } from "./create-invite";

function parseNullableString(value: FormDataEntryValue | null) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

function buildInvitesPath(projectSlug: string, params?: Record<string, string>) {
  const searchParams = new URLSearchParams(params);
  const queryString = searchParams.toString();
  return queryString ? `/builder/apps/${projectSlug}/invites?${queryString}` : `/builder/apps/${projectSlug}/invites`;
}

function parseLocalExpiration(formData: FormData) {
  const value = parseNullableString(formData.get("expiresAt"));
  if (!value) return null;
  const timezoneOffset = Number(formData.get("timezoneOffset") ?? 0);
  if (!Number.isFinite(timezoneOffset) || Math.abs(timezoneOffset) > 14 * 60) return value;
  const localAsUtc = new Date(`${value}:00Z`);
  if (Number.isNaN(localAsUtc.getTime())) return value;
  return new Date(localAsUtc.getTime() + timezoneOffset * 60_000).toISOString();
}

export async function createInviteLinkAction(formData: FormData) {
  const session = await requireBuilderSession();
  const projectSlug = String(formData.get("projectSlug"));
  const releaseId = parseNullableString(formData.get("releaseId"));
  const context: Record<string, string> = releaseId ? { releaseId } : {};

  const parsed = inviteInputSchema.safeParse({
    projectId: formData.get("projectId"),
    releaseId,
    testerGroupId: parseNullableString(formData.get("testerGroupId")),
    label: formData.get("label"),
    maxUses: parseNullableString(formData.get("maxUses")),
    expiresAt: parseLocalExpiration(formData),
  });

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const message = issue?.message ?? "Invalid invite settings.";

    redirect(buildInvitesPath(projectSlug, { ...context, error: message }));
  }
  const invite = await createInvite(session.user.id, parsed.data).catch(error => {
    if (!(error instanceof AppError) || error.status === 404) throw error;
    redirect(buildInvitesPath(projectSlug, { ...context, error: error.message }));
  });

  revalidatePath(`/builder/apps/${invite.slug}/invites`);
  redirect(buildInvitesPath(invite.slug, { created: invite.id, ...context }));
}

export async function revokeInviteLinkAction(formData: FormData) {
  const session = await requireBuilderSession();
  const projectSlug = String(formData.get("projectSlug"));
  const inviteId = String(formData.get("inviteId"));

  const invite = await prisma.inviteLink.findUnique({
    where: { id: inviteId },
    include: {
      project: {
        select: {
          ownerId: true,
          deletedAt: true,
        },
      },
    },
  });

  if (!invite || invite.project.ownerId !== session.user.id || invite.project.deletedAt) {
    throw new Error("Invite not found.");
  }

  if (!invite.revokedAt) {
    await prisma.$transaction(async (tx) => {
      await tx.inviteLink.update({ where: { id: invite.id }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({
        data: { actorUserId: session.user.id, action: "invite.revoked", targetType: "InviteLink", targetId: invite.id },
      });
    });
  }

  revalidatePath(`/builder/apps/${projectSlug}/invites`);
  const selected = parseNullableString(formData.get("selectedReleaseId"));
  redirect(buildInvitesPath(projectSlug, selected ? { releaseId: selected } : undefined));
}
