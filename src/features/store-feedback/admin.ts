import { randomUUID } from "node:crypto";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { isStoreImportEnabled } from "./enabled";
import { allowedSession } from "./policy";

const pageSize = 8;

function requireEnabled() {
  if (!isStoreImportEnabled()) throw new AppError("Store imports are disabled.", 404, "STORE_DISABLED");
}

export async function pendingStoreImports(adminSessionId: string, page: number) {
  requireEnabled();
  return prisma.$transaction(async tx => {
    const reviewer = await allowedSession(tx, adminSessionId, true);
    const rows = await tx.storeLink.findMany({
      where: { status: "PENDING", ownerId: { not: reviewer } },
      orderBy: [{ checkedAt: "asc" }, { projectId: "asc" }],
      skip: (page - 1) * pageSize, take: pageSize + 1,
      select: {
        projectId: true, ownerId: true, revision: true, checkedAt: true, versionCode: true,
        listingName: true, packageName: true, appMint: true, wallet: true, authority: true,
        project: { select: { androidPackageName: true, approvedSignerSha256: true } },
      },
    });
    const visible = rows.slice(0, pageSize);
    // A project may have several historical listings. Never substitute the newest version.
    const versions = visible.length ? await tx.storeVersion.findMany({
      where: { OR: visible.map(({ projectId, versionCode }) => ({ projectId, versionCode })) },
      select: {
        projectId: true, versionCode: true, versionName: true, listingMint: true,
        apkSha256: true, certificateSha256: true,
      },
    }) : [];
    return {
      hasNext: rows.length > pageSize,
      items: visible.map(link => ({
        ...link,
        version: versions.find(v => v.projectId === link.projectId && v.versionCode === link.versionCode),
      })),
    };
  }, { isolationLevel: "RepeatableRead" });
}

export async function declineStoreLink(adminSessionId: string, projectId: string, revision: string) {
  requireEnabled();
  return prisma.$transaction(async tx => {
    const reviewer = await allowedSession(tx, adminSessionId, true);
    const changed = await tx.storeLink.updateMany({
      where: { projectId, revision, status: "PENDING", ownerId: { not: reviewer } },
      data: { status: "REVOKED", reason: "DECLINED", revision: randomUUID() },
    });
    if (changed.count !== 1) throw new AppError("Request changed.", 409, "STORE_CONFLICT");
    await tx.storeLinkChallenge.deleteMany({ where: { projectId } });
    await tx.auditLog.create({
      data: {
        actorUserId: reviewer, action: "store.link.declined", targetType: "AppProject",
        targetId: projectId, metadataJson: { revision },
      },
    });
  }, { isolationLevel: "Serializable" });
}
