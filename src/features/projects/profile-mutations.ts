import type { z } from "zod";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { createProjectWithinQuota } from "@/src/lib/project-quota";
import type { projectInputSchema } from "@/src/lib/validation";

type Profile = z.output<typeof projectInputSchema>;

export function createProject(userId: string, profile: Profile) {
  return createProjectWithinQuota({
    userId,
    name: profile.name,
    publisherName: profile.publisherName || null,
    description: profile.description || null,
  });
}

export async function updateProjectProfile(
  userId: string, projectId: string, profile: Profile, expectedUpdatedAt?: string,
) {
  const where = { id: projectId, ownerId: userId, deletedAt: null };
  return prisma.$transaction(async tx => {
    const project = await tx.appProject.findFirst({
      where, select: { slug: true, updatedAt: true },
    });
    if (!project) throw new AppError("Project not found.", 404, "NOT_FOUND");
    const stale = new AppError("This project changed. Refresh before saving again.", 409, "STALE_PROJECT");
    if (expectedUpdatedAt && Date.parse(expectedUpdatedAt) !== project.updatedAt.getTime()) throw stale;

    const result = await tx.appProject.updateMany({
      where: { ...where, updatedAt: project.updatedAt },
      data: {
        name: profile.name,
        description: profile.description || null,
        ...(profile.publisherName !== undefined ? { publisherName: profile.publisherName || null } : {}),
        updatedAt: new Date(Math.max(Date.now(), project.updatedAt.getTime() + 1)),
      },
    });
    if (!result.count) throw stale;
    await tx.auditLog.create({
      data: { actorUserId: userId, action: "project.updated", targetType: "AppProject", targetId: projectId },
    });
    return project.slug;
  });
}
