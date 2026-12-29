import type { z } from "zod";
import { privateRelease } from "@/src/features/betas/policy";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { createInviteToken, encryptInviteToken, hashInviteToken } from "@/src/lib/invite";
import { isTransactionConflict } from "@/src/lib/prisma-errors";
import type { inviteInputSchema } from "@/src/lib/validation";

export async function createInvite(
  userId: string, input: z.output<typeof inviteInputSchema>,
  scope?: { singleRelease: true; expectedUpdatedAt?: string },
) {
  const { projectId, releaseId, testerGroupId } = input;
  if (scope?.singleRelease && !releaseId) throw new AppError("Select a single release.");
  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
  try {
    return await prisma.$transaction(async tx => {
      const project = await tx.appProject.findFirst({
        where: { id: projectId, ownerId: userId, deletedAt: null },
        select: { slug: true, betaSuspendedAt: true },
      });
      if (!project) throw new AppError("Project not found.", 404, "NOT_FOUND");
      if (project.betaSuspendedAt) {
        throw new AppError("Distribution for this app is paused.", 409, "DISTRIBUTION_PAUSED");
      }

      if (releaseId) {
        const release = await tx.release.findFirst({
          where: { id: releaseId, projectId, deletedAt: null, status: "PUBLISHED", ...privateRelease },
          select: { updatedAt: true, accessPolicy: { select: { testerGroupId: true, allowPreviousReleases: true } } },
        });
        if (!release || (scope?.expectedUpdatedAt && Date.parse(scope.expectedUpdatedAt) !== release.updatedAt.getTime())) {
          throw new AppError("Select a published release from this project.", 409, "STALE_TARGET");
        }
        // A release-bound claim can also grant older builds under this policy.
        if (scope?.singleRelease && release.accessPolicy?.allowPreviousReleases !== false) {
          throw new AppError("This build does not support single-release invitations.", 409, "INVITE_SCOPE");
        }
        if (release.accessPolicy?.testerGroupId && release.accessPolicy.testerGroupId !== testerGroupId) {
          throw new AppError("Select the tester group required by this release.", 409, "GROUP_REQUIRED");
        }
      }
      if (testerGroupId && !await tx.testerGroup.findFirst({ where: { id: testerGroupId, projectId } })) {
        throw new AppError("The selected tester group does not belong to this project.");
      }
      if (expiresAt && expiresAt <= new Date()) {
        throw new AppError("Invite expiration must be in the future.", 400, "INVITE_EXPIRED");
      }

      const token = createInviteToken();
      const invite = await tx.inviteLink.create({
        data: {
          projectId, releaseId, testerGroupId, createdById: userId, label: input.label,
          tokenHash: hashInviteToken(token), tokenCiphertext: encryptInviteToken(token),
          maxUses: input.maxUses ?? null, expiresAt,
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: { actorUserId: userId, action: "invite.created", targetType: "InviteLink", targetId: invite.id },
      });
      return { slug: project.slug, id: invite.id };
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (isTransactionConflict(error)) throw new AppError("Refresh and try again.", 409, "INVITE_CONFLICT");
    throw error;
  }
}
