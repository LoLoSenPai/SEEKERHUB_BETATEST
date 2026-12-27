import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { AppError } from "@/src/lib/errors";
import { withAccessTransaction } from "@/src/lib/access-transaction";
import { activeBetaRelease, availability } from "./policy";
import { assertPublicCertificate, assertSigner, requireOpenBetas } from "./publication";
import { queueNotification } from "@/src/features/notifications/enqueue";

export const reviewInput = z.strictObject({
  action: z.enum(["approve", "reject", "feature", "unfeature", "suspend", "restore", "resolve"]),
  updatedAt: z.iso.datetime(),
  note: z.string().trim().min(5).max(500).optional(),
  reportId: z.cuid().optional(),
}).refine(value => !["reject", "suspend", "restore", "resolve"].includes(value.action) || value.note, "Please explain this decision.")
  .refine(value => (value.action === "resolve") === Boolean(value.reportId), "Select a specific report to resolve.");

export async function assertModerator(tx: Prisma.TransactionClient, userId: string) {
  const admin = await tx.builderProfile.findFirst({ where: {
    userId, status: "ACTIVE", isAdmin: true, user: { isAnonymous: false, emailVerified: true },
  }, select: { id: true } });
  if (!admin) throw new AppError("Administrator access is required.", 403, "ADMIN_REQUIRED");
}

// Project suspensions outlive the retention period of an individual APK.
// Only use this fallback after the listing that triggered the hold was purged.
export const orphanHold = {
  betaSuspendedAt: { not: null }, deletedAt: null, releases: { none: { betaListing: { review: "SUSPENDED" } } },
} satisfies Prisma.AppProjectWhereInput;

export async function restoreAfterPurge(userId: string, fields: unknown) {
  requireOpenBetas();
  const { projectId, suspendedAt, note } = z.strictObject({
    projectId: z.cuid(), suspendedAt: z.iso.datetime(), note: z.string().trim().min(5).max(500),
  }).parse(fields);
  return withAccessTransaction(async tx => {
    await assertModerator(tx, userId);
    const restored = await tx.appProject.updateMany({
      where: { ...orphanHold, id: projectId, betaSuspendedAt: new Date(suspendedAt) },
      data: { betaSuspendedAt: null },
    });
    if (restored.count !== 1) throw new AppError("Suspension changed. Refresh and retry.", 409, "BETA_CHANGED");
    await queueNotification(tx, { kind: "RESTORED", subjectId: projectId, eventId: suspendedAt });
    await queueNotification(tx, { kind: "BETA_REVIEW", subjectId: projectId });
    await tx.auditLog.create({ data: {
      actorUserId: userId, action: "beta.restoreAfterPurge", targetType: "AppProject", targetId: projectId,
      metadataJson: { note, suspendedAt },
    } });
  });
}

export async function reviewBeta(id: string, userId: string, input: z.infer<typeof reviewInput>) {
  requireOpenBetas();
  return withAccessTransaction(async tx => {
    await assertModerator(tx, userId);
    const listing = await tx.betaListing.findUnique({
      where: { id }, include: { release: { include: {
        project: true, buildAsset: { select: { signerSha256: true, androidDebugCertificate: true } }, _count: { select: { enrollments: true } },
      } } },
    });
    if (!listing) throw new AppError("Beta not found.", 404, "NOT_FOUND");
    const { release } = listing;
    const { project } = release;
    const { action, note, reportId } = input;
    const stale = new AppError("This beta changed. Refresh and review the current submission.", 409, "BETA_CHANGED");
    if (listing.updatedAt.getTime() !== Date.parse(input.updatedAt)) throw stale;
    const now = new Date();
    const update: Prisma.BetaListingUpdateManyMutationInput = {
      updatedAt: new Date(Math.max(now.getTime(), listing.updatedAt.getTime() + 1)),
    };

    if (action === "resolve" && reportId) {
      const resolved = await tx.betaReport.updateMany({
        where: { id: reportId, listingId: id, resolvedAt: null }, data: { resolvedAt: now },
      });
      if (!resolved.count) throw stale;
    } else if (action === "suspend" || action === "restore") {
      const suspend = action === "suspend";
      if (suspend ? project.betaSuspendedAt : (!project.betaSuspendedAt || listing.review !== "SUSPENDED")) throw stale;
      await tx.appProject.update({ where: { id: project.id }, data: { betaSuspendedAt: suspend ? now : null } });
      if (suspend) {
        update.reapprovalRequired = listing.mode === "PUBLIC" && !listing.withdrawnAt;
        await tx.betaListing.updateMany({
          where: { id: { not: id }, mode: "PUBLIC", withdrawnAt: null, release: { projectId: project.id } },
          data: { reapprovalRequired: true },
        });
        await tx.betaListing.updateMany({
          where: { id: { not: id }, mode: "PUBLIC", review: "APPROVED", withdrawnAt: null, release: { projectId: project.id } },
          data: { review: "PENDING", reviewNote: "Requires a fresh review after project suspension.", reviewedAt: null, featured: false },
        });
      }
      // A suspended public build may never appear merely because enforcement was lifted.
      update.review = suspend ? "SUSPENDED" : listing.mode === "PUBLIC" ? "PENDING" : "APPROVED";
      update.reviewNote = note;
      update.reviewedAt = now;
      update.featured = false;
    } else {
      if (project.betaSuspendedAt || listing.withdrawnAt || listing.mode !== "PUBLIC") throw stale;
      if (action === "approve" || action === "feature") {
        const live = await tx.release.findFirst({ where: { id: release.id, ...activeBetaRelease }, select: { id: true } });
        const closed = availability(listing, release._count.enrollments, now) !== "open";
        // Full or closed builds with testers may need re-approval after a hold.
        if (!live || (closed && (action !== "approve" || (!release._count.enrollments && !listing.reapprovalRequired)))) throw stale;
      }
      if (action === "feature" || action === "unfeature") {
        if (listing.review !== "APPROVED" || listing.featured === (action === "feature")) throw stale;
        if (action === "feature") await tx.betaListing.updateMany({ where: { featured: true }, data: { featured: false } });
        update.featured = action === "feature";
      } else {
        if (listing.review !== "PENDING" || (action !== "reject" && action !== "approve")) throw stale;
        if (action === "approve") {
          assertPublicCertificate(release.buildAsset?.androidDebugCertificate);
          update.reapprovalRequired = false;
          const identity = assertSigner(project, release.buildAsset?.signerSha256 ?? null);
          const pin = await tx.betaPackage.upsert({
            where: { packageName: identity.packageName }, create: identity, update: {},
          });
          assertSigner({ ...project, approvedSignerSha256: pin.signerSha256 }, identity.signerSha256);
          await tx.appProject.update({ where: { id: project.id }, data: { approvedSignerSha256: pin.signerSha256 } });
        }
        update.review = action === "approve" ? "APPROVED" : "REJECTED";
        update.reviewNote = note ?? null;
        update.reviewedAt = now;
      }
    }
    const saved = await tx.betaListing.updateMany({ where: { id, updatedAt: listing.updatedAt }, data: update });
    if (saved.count !== 1) throw stale;
    if (action === "approve" || action === "reject") {
      await queueNotification(tx, {
        kind: action === "approve" ? "APPROVED" : "REJECTED", subjectId: release.id, eventId: input.updatedAt,
      });
    } else if (action === "suspend" || action === "restore") {
      await queueNotification(tx, {
        kind: action === "suspend" ? "SUSPENDED" : "RESTORED", subjectId: project.id, eventId: input.updatedAt,
      });
      if (action === "restore") await queueNotification(tx, { kind: "BETA_REVIEW", subjectId: project.id });
    }
    await tx.auditLog.create({ data: {
      actorUserId: userId, action: "beta." + action, targetType: "BetaListing", targetId: id,
      metadataJson: { projectId: release.projectId, previousReview: listing.review, note, reportId },
    } });
    return { id };
  });
}
