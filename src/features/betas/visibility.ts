import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { withAccessTransaction } from "@/src/lib/access-transaction";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { betaDetailsSchema, releaseInvitationSchema } from "@/src/lib/validation";
import { assertPublicCertificate, assertSigner, requireOpenBetas, snapshot } from "./publication";
import { verifyStoredApk } from "./stored-apk";
import { queueNotification } from "@/src/features/notifications/enqueue";
import { visibilityRevision } from "./policy";

const confirm = { revision: z.string().min(1).max(200), consent: z.literal(true) };
export const visibilityInput = z.discriminatedUnion("mode", [
  z.strictObject({ ...confirm, mode: z.literal("PRIVATE") }),
  z.strictObject({
    ...confirm, mode: z.enum(["PUBLIC", "UNLISTED"]), details: betaDetailsSchema,
    maxSeats: releaseInvitationSchema.shape.maxUses.unwrap(),
    closesAt: releaseInvitationSchema.shape.expiresAt.unwrap(),
  }),
]);

type Input = z.infer<typeof visibilityInput>;

function stale() {
  return new AppError("This release changed. Refresh and check its visibility before trying again.", 409, "BETA_CHANGED");
}

async function loadRelease(db: Prisma.TransactionClient, userId: string, id: string, input: Input) {
  const release = await db.release.findFirst({
    where: {
      id, status: "PUBLISHED", deletedAt: null,
      project: { ownerId: userId, deletedAt: null, owner: { builderProfile: { status: "ACTIVE" } } },
    },
    include: {
      project: true, buildAsset: true, betaListing: true, _count: { select: { enrollments: true } },
      accessPolicy: { include: { _count: { select: { walletEntries: true } } } },
    },
  });
  if (!release) throw new AppError("Published release not found.", 404, "NOT_FOUND");
  const { project, accessPolicy, betaListing, buildAsset } = release;
  if (project.betaSuspendedAt || betaListing?.review === "SUSPENDED") {
    throw new AppError("Distribution for this app is suspended.", 403, "APP_SUSPENDED");
  }
  if (betaListing?.reapprovalRequired) {
    throw new AppError("This version needs a fresh admin approval after a suspension.", 409, "REAPPROVAL_REQUIRED");
  }
  const current = !betaListing || betaListing.withdrawnAt ? "PRIVATE" : betaListing.mode;
  if (input.revision !== visibilityRevision(release) || current === input.mode || !accessPolicy) throw stale();
  if (input.mode !== "PRIVATE") {
    if (!buildAsset?.validatedAt) throw new AppError("This APK has not been validated.", 409, "APK_UNAVAILABLE");
    if (accessPolicy.testerGroupId || accessPolicy._count.walletEntries) {
      throw new AppError("Remove the tester group or wallet allowlist in Edit access policy first.", 409, "PRIVATE_AUDIENCE");
    }
    if (input.maxSeats !== null && input.maxSeats < release._count.enrollments) {
      throw new AppError("The limit cannot be lower than the number of enrolled testers.", 409, "BETA_CAPACITY");
    }
    if (input.closesAt && Date.parse(input.closesAt) <= Date.now()) {
      throw new AppError("Choose a future enrollment deadline.", 409, "BETA_EXPIRED");
    }
  }
  return { ...release, current, accessPolicy };
}

type Build = Awaited<ReturnType<typeof loadRelease>>;

async function signerRequirement(db: Prisma.TransactionClient, { project }: Build, mode: Input["mode"]) {
  const pin = project.androidPackageName && await db.betaPackage.findUnique({ where: { packageName: project.androidPackageName } });
  if (mode !== "PUBLIC" && !pin && !project.approvedSignerSha256) return null;
  return { ...project, approvedSignerSha256: pin ? pin.signerSha256 : project.approvedSignerSha256 };
}

// Large legacy files are streamed and verified outside the DB transaction. A
// stale inspection must never certify a different asset or a newer submission.
async function inspectIfNeeded(userId: string, releaseId: string, input: Input) {
  if (input.mode === "PRIVATE") return null;
  const release = await loadRelease(prisma, userId, releaseId, input);
  const { buildAsset: asset, project: { androidPackageName: packageName }, versionCode, versionName } = release;
  const needsCertificateCheck = input.mode === "PUBLIC" && asset?.androidDebugCertificate == null;
  if (!asset || !packageName || (asset.signerSha256 && !needsCertificateCheck) ||
      !await signerRequirement(prisma, release, input.mode)) return null;
  const certificate = await verifyStoredApk({ asset, packageName, versionName, versionCode });
  if (asset.signerSha256 && asset.signerSha256 !== certificate.signerSha256) {
    throw new AppError("The stored APK certificate does not match this release.", 409, "APK_MISMATCH");
  }
  if (input.mode === "PUBLIC") assertPublicCertificate(certificate.androidDebugCertificate);
  return { certificate, asset, packageName, versionName, versionCode };
}

export async function changeVisibility(userId: string, releaseId: string, input: Input) {
  requireOpenBetas();
  const inspected = await inspectIfNeeded(userId, releaseId, input);
  return withAccessTransaction(async tx => {
    // READ COMMITTED refreshes the enrollment count after waiting for joinBeta.
    // Also serialize first-time conversions (no listing yet) and policy edits.
    await tx.$queryRaw`SELECT id FROM "BetaListing" WHERE "releaseId" = ${releaseId} FOR UPDATE`;
    await tx.$queryRaw`
      SELECT r.id FROM "Release" r
      JOIN "AppProject" p ON p.id = r."projectId"
      JOIN "AccessPolicy" a ON a."releaseId" = r.id
      JOIN "BuilderProfile" owner ON owner."userId" = p."ownerId"
      WHERE r.id = ${releaseId} AND p."ownerId" = ${userId}
      FOR UPDATE OF r, a, p, owner`;
    const release = await loadRelease(tx, userId, releaseId, input);
    const { betaListing: old, current, project, buildAsset } = release;
    if (old) await tx.betaListingRevision.deleteMany({ where: { listingId: old.id } });
    const now = new Date();
    const updatedAt = new Date(Math.max(now.getTime(), release.updatedAt.getTime() + 1, (old?.updatedAt.getTime() ?? 0) + 1));
    await tx.release.update({ where: { id: releaseId }, data: { updatedAt } });
    let listingId: string;
    if (input.mode === "PRIVATE") {
      if (!old) throw stale();
      listingId = old.id;
      await tx.betaListing.update({
        where: { id: old.id }, data: { withdrawnAt: now, closedAt: now, featured: false, updatedAt },
      });
      await tx.accessPolicy.update({ where: { releaseId }, data: { requireInviteAcceptance: true } });
    } else {
      const expected = await signerRequirement(tx, release, input.mode);
      if (inspected) {
        const { asset, certificate, packageName, versionCode, versionName } = inspected;
        if (!buildAsset || asset.id !== buildAsset.id || asset.sha256Checksum !== buildAsset.sha256Checksum ||
            asset.signerSha256 !== buildAsset.signerSha256 || asset.androidDebugCertificate !== buildAsset.androidDebugCertificate ||
            asset.fileSizeBytes !== buildAsset.fileSizeBytes || asset.bucket !== buildAsset.bucket ||
            asset.storageKey !== buildAsset.storageKey || packageName !== project.androidPackageName ||
            versionCode !== release.versionCode || versionName !== release.versionName) throw stale();
        await tx.buildAsset.update({ where: { id: asset.id }, data: certificate });
      }
      if (expected) assertSigner(expected, inspected?.certificate.signerSha256 ?? buildAsset?.signerSha256 ?? null);
      if (input.mode === "PUBLIC") assertPublicCertificate(inspected?.certificate.androidDebugCertificate ?? buildAsset?.androidDebugCertificate);

      // Rotate the bearer URL, not the release. Reports follow the listing via
      // ON UPDATE CASCADE; feedback, grants and downloads stay on the release.
      listingId = randomUUID();
      const data = {
        ...input.details, ...await snapshot(tx, project), id: listingId, mode: input.mode,
        maxSeats: input.maxSeats, closesAt: input.closesAt ? new Date(input.closesAt) : null,
        review: input.mode === "PUBLIC" ? "PENDING" : "APPROVED",
        privateGrantsUntil: current === "PRIVATE" ? now : old?.privateGrantsUntil,
        withdrawnAt: null, featured: false, reviewedAt: null, reviewNote: null, changesRequested: false, closedAt: null, updatedAt,
      } satisfies Prisma.BetaListingUpdateInput;
      if (old) await tx.betaListing.update({ where: { id: old.id }, data });
      else await tx.betaListing.create({ data: { ...data, releaseId } });
      if (input.mode === "PUBLIC") await queueNotification(tx, { kind: "BETA_REVIEW", subjectId: listingId });
    }
    await tx.auditLog.create({ data: {
      actorUserId: userId, action: "release.visibility_changed", targetType: "Release", targetId: releaseId,
      metadataJson: { from: current, to: input.mode, previousListingId: old?.id ?? null, listingId, signerRechecked: Boolean(inspected) },
    } });
    return { mode: input.mode, slug: project.slug, previousListingId: old?.id };
  }, Prisma.TransactionIsolationLevel.ReadCommitted);
}
