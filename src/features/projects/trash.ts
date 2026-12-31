import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/src/lib/db";

const retention = 7 * 24 * 60 * 60_000;
const asset = { select: { storageKey: true } } as const;
const selection = z.array(z.object({
  kind: z.enum(["project", "release"]),
  id: z.string().min(1).max(128),
  deletedAt: z.iso.datetime(),
})).min(1).max(1000);
export type TrashRef = z.infer<typeof selection>[number];

export class TrashChanged extends Error {}

function log(ownerId: string, project: boolean, id: string, event: string) {
  return {
    actorUserId: ownerId, targetType: project ? "AppProject" : "Release", targetId: id,
    action: (project ? "project." : "release.") + event,
  };
}

export async function moveToTrash(ownerId: string, projectId: string, releaseId?: string, confirmedName?: string) {
  await prisma.$transaction(async tx => {
    const project = await tx.appProject.findFirst({
      where: { id: projectId, ownerId, deletedAt: null },
      select: { name: true, releases: { select: { id: true, deletedAt: true, buildAsset: asset } } },
    });
    if (!project || (!releaseId && confirmedName !== project.name)) throw new TrashChanged();
    const active = project.releases.filter(r => !r.deletedAt && (!releaseId || r.id === releaseId));
    if (releaseId && !active.length) throw new TrashChanged();

    // The timestamp shared by the project and its active builds identifies this batch.
    // Never re-date or reschedule a build that was already in the trash.
    const used = new Set(project.releases.map(r => r.deletedAt?.getTime()));
    let stamp = Date.now();
    while (used.has(stamp)) stamp++;
    const deletedAt = new Date(stamp);
    const purgeAfter = new Date(stamp + retention);
    if (!releaseId) await tx.appProject.update({
      where: { id: projectId, ownerId, deletedAt: null }, data: { deletedAt, purgeAfter },
    });
    if (active.length) {
      const changed = await tx.release.updateMany({
        where: { projectId, deletedAt: null, id: { in: active.map(r => r.id) } }, data: { deletedAt, purgeAfter },
      });
      if (changed.count !== active.length) throw new TrashChanged();
      const tasks = active.flatMap(r => r.buildAsset ? [{
        storageKey: r.buildAsset.storageKey, resourceType: "Release", resourceId: r.id, scheduledFor: purgeAfter,
      }] : []);
      if (tasks.length) await tx.storageDeletionTask.createMany({ data: tasks });
    }
    await tx.auditLog.create({ data: log(ownerId, !releaseId, releaseId ?? projectId, "trashed") });
  }, { isolationLevel: "Serializable" });
}

// Scope the operation to the exact snapshot the owner saw, including on bulk deletion.
// The existing cleanup worker remains the sole owner of object deletion and quota refunds.
export async function changeTrash(ownerId: string, input: TrashRef[], operation: "restore" | "purge") {
  const refs = selection.parse(input);
  const projects = refs.filter(ref => ref.kind === "project");
  const releases = refs.filter(ref => ref.kind === "release");
  const restore = operation === "restore";
  if (restore && refs.length !== 1) throw new TrashChanged();
  await prisma.$transaction(async tx => {
    const now = new Date();
    const pending = { purgeAfter: { gt: now } };
    const projectWhere = { ownerId, ...pending, OR: projects.map(({ id, deletedAt }) => ({ id, deletedAt })) };
    const releaseWhere: Prisma.ReleaseWhereInput = {
      ...pending,
      OR: [
        ...releases.map(({ id, deletedAt }) => ({ id, deletedAt, project: { ownerId, deletedAt: null } })),
        ...projects.map(({ id, deletedAt }) => ({
          project: { id, ownerId, deletedAt, ...pending },
          deletedAt: restore ? deletedAt : { not: null },
        })),
      ],
    };
    const builds = await tx.release.findMany({ where: releaseWhere, select: { id: true, buildAsset: asset } });
    const ids = new Set(builds.map(r => r.id));
    if (releases.some(ref => !ids.has(ref.id))) throw new TrashChanged();
    const data = restore ? { deletedAt: null, purgeAfter: null } : { purgeAfter: now };
    if (projects.length) {
      const changed = await tx.appProject.updateMany({ where: projectWhere, data });
      if (changed.count !== projects.length) throw new TrashChanged();
    }
    if (builds.length) {
      const changed = await tx.release.updateMany({
        where: { id: { in: [...ids] }, deletedAt: { not: null }, ...pending }, data,
      });
      if (changed.count !== builds.length) throw new TrashChanged();
      const keys = builds.flatMap(r => r.buildAsset ? [r.buildAsset.storageKey] : []);
      if (keys.length) {
        const where: Prisma.StorageDeletionTaskWhereInput = {
          resourceType: "Release", resourceId: { in: [...ids] }, storageKey: { in: keys },
          status: { in: ["PENDING", "FAILED"] }, completedAt: null,
        };
        const tasks = restore
          ? await tx.storageDeletionTask.deleteMany({ where })
          : await tx.storageDeletionTask.updateMany({ where, data: { scheduledFor: now } });
        if (tasks.count !== keys.length) throw new TrashChanged();
      }
    }
    await tx.auditLog.createMany({ data: refs.map(ref =>
      log(ownerId, ref.kind === "project", ref.id, restore ? "restored" : "purge_requested")) });
  }, { isolationLevel: "Serializable" });
}
