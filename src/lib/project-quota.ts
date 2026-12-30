import { randomUUID } from "node:crypto";
import { Prisma, type AppProject } from "@prisma/client";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { isTransactionConflict, isUniqueConstraintError } from "@/src/lib/prisma-errors";
import { toSlug } from "@/src/lib/utils";

export async function createProjectWithinQuota(input: {
  userId: string;
  name: string;
  publisherName?: string | null;
  description: string | null;
  // Internal only. Run dependent writes in the same quota-checked, retryable transaction.
  onCreate?: (tx: Prisma.TransactionClient, project: AppProject) => Promise<void>;
}) {
  const baseSlug = toSlug(input.name) || "app";
  let slugSequence = 1;

  for (let attempt = 0; attempt < 10; attempt += 1) {
    // Popular names must not exhaust the retry budget on predictable collisions.
    const suffix = slugSequence <= 3 ? slugSequence : randomUUID().slice(0, 8);
    const slug = slugSequence === 1 ? baseSlug : `${baseSlug}-${suffix}`;
    try {
      return await prisma.$transaction(
        async (tx) => {
          const profile = await tx.builderProfile.findUnique({ where: { userId: input.userId } });
          if (!profile || profile.status !== "ACTIVE") {
            throw new AppError("An active builder account is required.", 403, "BUILDER_REQUIRED");
          }

          const projectCount = await tx.appProject.count({ where: { ownerId: input.userId } });
          if (projectCount >= profile.maxProjects) {
            throw new AppError("Your builder project quota is full.", 409, "PROJECT_QUOTA_EXCEEDED");
          }

          const project = await tx.appProject.create({
            data: {
              ownerId: input.userId,
              slug,
              name: input.name,
              publisherName: input.publisherName,
              description: input.description,
            },
          });
          await tx.auditLog.create({
            data: {
              actorUserId: input.userId,
              action: "project.created",
              targetType: "AppProject",
              targetId: project.id,
            },
          });
          await input.onCreate?.(tx, project);
          return project;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (isTransactionConflict(error)) continue;
      if (isUniqueConstraintError(error)) {
        slugSequence += 1;
        continue;
      }
      throw error;
    }
  }

  throw new AppError("Unable to allocate a project slug safely.", 409, "PROJECT_CREATE_CONFLICT");
}
