import type { AppProject, BuildAsset, Prisma } from "@prisma/client";
import { z } from "zod";
import type { PublishReleaseInput } from "@/src/features/releases/publish-input";
import { AppError } from "@/src/lib/errors";
import { queueNotification } from "@/src/features/notifications/enqueue";
import { withAccessTransaction } from "@/src/lib/access-transaction";
import { betaDetailsSchema } from "@/src/lib/validation";
import { openBetasEnabled } from "./policy";

export function requireOpenBetas() {
  if (!openBetasEnabled()) throw new AppError("Open betas are not available.", 404, "BETAS_DISABLED");
}

export function assertPublicCertificate(debug: boolean | null | undefined) {
  if (debug == null) throw new AppError(
    "This signing certificate still needs verification. Open the saved draft and choose Verify saved APK. No new upload is needed.",
    409, "SIGNER_REQUIRED",
  );
  if (debug) throw new AppError(
    "This APK is signed with an Android Debug certificate. Keep it private or unlisted, or upload a new build signed with your release key for Explore.",
    409, "APK_DEBUG_CERTIFICATE",
  );
}

export function assertSigner(project: Pick<AppProject, "androidPackageName" | "approvedSignerSha256">, signer: string | null) {
  if (!project.androidPackageName || !signer || !/^[a-f0-9]{64}$/.test(signer)) {
    throw new AppError("We could not verify a supported signing certificate. Use a single-signer release APK or publish privately.", 409, "SIGNER_REQUIRED");
  }
  if (project.approvedSignerSha256 && project.approvedSignerSha256 !== signer) {
    throw new AppError("This APK uses a different signing certificate from the approved app.", 409, "SIGNER_MISMATCH");
  }
  return { packageName: project.androidPackageName, signerSha256: signer };
}

export async function snapshot(tx: Prisma.TransactionClient, project: AppProject) {
  const media = await tx.projectMedia.findMany({
    where: { projectId: project.id, status: "READY", deletedAt: null },
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  return { name: project.name, description: project.description, mediaIds: media.map(m => m.id) };
}

export async function publishBeta(
  tx: Prisma.TransactionClient,
  release: { id: string; project: AppProject; buildAsset: BuildAsset | null },
  input: PublishReleaseInput,
) {
  const { beta, maxUses, expiresAt } = input.invitation;
  if (!beta) return null;
  requireOpenBetas();
  if (!input.confirmAudienceBroadening) {
    throw new AppError("Confirm that you want to open this build to new testers.", 409, "AUDIENCE_CONFIRMATION_REQUIRED");
  }
  if (release.project.betaSuspendedAt) throw new AppError("Distribution for this app is suspended.", 403, "APP_SUSPENDED");
  const needsReview = beta.mode === "PUBLIC";
  if (needsReview) assertPublicCertificate(release.buildAsset?.androidDebugCertificate);
  const { project } = release;
  const pin = project.androidPackageName ? await tx.betaPackage.findUnique({ where: { packageName: project.androidPackageName } }) : null;
  if (needsReview || pin || project.approvedSignerSha256) {
    assertSigner({ ...project, approvedSignerSha256: pin?.signerSha256 ?? project.approvedSignerSha256 }, release.buildAsset?.signerSha256 ?? null);
  }
  const listing = await tx.betaListing.create({
    data: {
      ...beta, ...await snapshot(tx, release.project), releaseId: release.id,
      maxSeats: maxUses, closesAt: expiresAt ? new Date(expiresAt) : null,
      review: needsReview ? "PENDING" : "APPROVED",
    },
    select: { id: true },
  });
  if (needsReview) await queueNotification(tx, { kind: "BETA_REVIEW", subjectId: listing.id });
  return listing.id;
}

export const manageInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["close", "reopen"]), updatedAt: z.iso.datetime() }),
  z.strictObject({
    action: z.literal("resubmit"), updatedAt: z.iso.datetime(),
    consent: z.literal(true), details: betaDetailsSchema,
  }),
]);

export async function manageBeta(id: string, userId: string, input: z.infer<typeof manageInput>) {
  requireOpenBetas();
  return withAccessTransaction(async tx => {
    const listing = await tx.betaListing.findFirst({
      where: { id, withdrawnAt: null, release: {
        status: "PUBLISHED", deletedAt: null, project: {
          ownerId: userId, deletedAt: null, betaSuspendedAt: null, owner: { builderProfile: { status: "ACTIVE" } },
        },
      } },
      include: { release: { include: { project: true, buildAsset: { select: { signerSha256: true, androidDebugCertificate: true } } } } },
    });
    if (!listing) throw new AppError("Beta not found.", 404, "NOT_FOUND");
    const { action } = input;
    const stale = new AppError("This beta changed. Refresh and try again.", 409, "BETA_CHANGED");
    if (listing.updatedAt.getTime() !== Date.parse(input.updatedAt)) throw stale;
    const updatedAt = new Date(Math.max(Date.now(), listing.updatedAt.getTime() + 1));
    const editLive = action === "resubmit" && listing.review === "APPROVED";
    let data: Prisma.BetaListingUpdateManyMutationInput;
    if (action === "resubmit") {
      if (listing.mode !== "PUBLIC" || listing.review === "SUSPENDED" || !input.consent) throw stale;
      assertPublicCertificate(listing.release.buildAsset?.androidDebugCertificate);
      assertSigner(listing.release.project, listing.release.buildAsset?.signerSha256 ?? null);
      const submitted = { ...await snapshot(tx, listing.release.project), ...input.details };
      if (editLive) {
        // Keep the entire approved snapshot, URL and enrollment policy in service until approval.
        const proposal = { ...submitted, status: "PENDING" as const, reviewNote: null, updatedAt };
        await tx.betaListingRevision.upsert({
          where: { listingId: id }, create: { listingId: id, ...proposal }, update: proposal,
        });
        data = { updatedAt };
      } else {
        data = { ...submitted, review: "PENDING", changesRequested: false, reviewedAt: null, reviewNote: null, updatedAt };
      }
    } else {
      if (listing.review !== "APPROVED" || Boolean(listing.closedAt) !== (action === "reopen")) throw stale;
      data = { closedAt: action === "close" ? new Date() : null, featured: false, updatedAt };
    }
    if (action !== "close" && !editLive && listing.closesAt && listing.closesAt <= new Date()) {
      throw new AppError("The closing date has passed. Publish a new version instead.", 409, "BETA_EXPIRED");
    }
    const saved = await tx.betaListing.updateMany({
      where: { id, updatedAt: listing.updatedAt }, data,
    });
    if (saved.count !== 1) throw stale;
    if (action === "resubmit") await queueNotification(tx, { kind: "BETA_REVIEW", subjectId: id });
    await tx.auditLog.create({ data: {
      actorUserId: userId, action: editLive ? "beta.revision.submit" : "beta." + action, targetType: "BetaListing", targetId: id,
    } });
    return { id };
  });
}
