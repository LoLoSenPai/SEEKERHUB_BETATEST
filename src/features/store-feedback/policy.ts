import type { Prisma } from "@prisma/client";
import { AppError } from "@/src/lib/errors";
import { storeVerificationEnabled } from "./verification";

export const freshForMs = 15 * 60_000;
export const projectFields = {
  id: true, ownerId: true, androidPackageName: true, approvedSignerSha256: true,
  deletedAt: true, betaSuspendedAt: true,
  owner: { select: { isAnonymous: true, emailVerified: true, builderProfile: { select: { status: true } } } },
} satisfies Prisma.AppProjectSelect;
type Project = Prisma.AppProjectGetPayload<{ select: typeof projectFields }>;

export function activeProject(project: Project | null, ownerId: string): project is Project {
  return !!project && project.ownerId === ownerId && !project.deletedAt && !project.betaSuspendedAt &&
    !project.owner.isAnonymous && project.owner.emailVerified && project.owner.builderProfile?.status === "ACTIVE";
}

export async function allowedSession(db: Prisma.TransactionClient, sessionId: string, admin = false) {
  // sessionId must come from the authenticated server session, never the request body.
  if (!sessionId) throw new AppError("Active publisher session required.", 403, "STORE_FORBIDDEN");
  const session = await db.session.findFirst({
    where: {
      id: sessionId, expiresAt: { gt: new Date() }, impersonatedBy: null,
      user: { isAnonymous: false, emailVerified: true, builderProfile: { status: "ACTIVE", ...(admin && { isAdmin: true }) } },
    },
    select: { userId: true },
  });
  if (!session) throw new AppError("Active publisher session required.", 403, "STORE_FORBIDDEN");
  return session.userId;
}

export async function matchesProject(db: Prisma.TransactionClient, project: Project, pkg: string, certificate: string) {
  if ((project.androidPackageName && project.androidPackageName !== pkg) ||
      (project.approvedSignerSha256 && project.approvedSignerSha256 !== certificate)) return false;
  const pin = await db.betaPackage.findUnique({ where: { packageName: pkg } });
  return !pin || pin.signerSha256 === certificate;
}

// Authorize the channel before refreshing it. A stale context cannot read threads.
export async function storeContext(db: Prisma.TransactionClient, where: { liveId: string } | { projectId: string }, sessionId: string | null) {
  if (!storeVerificationEnabled()) return null;
  const now = new Date();
  const session = sessionId && await db.session.findFirst({
    where: { id: sessionId, expiresAt: { gt: now }, impersonatedBy: null },
    select: { userId: true },
  });
  if (sessionId && !session) return null;
  return resolveStoreContext(db, where, session ? session.userId : null);
}

// For a publisher connection already authenticated in the same transaction.
// Never treat a missing owner as a visitor or fall back to tester access.
export async function publisherStoreContext(db: Prisma.TransactionClient, projectId: string, ownerId: string) {
  if (!storeVerificationEnabled() || !ownerId || !projectId) return null;
  return resolveStoreContext(db, { projectId, ownerId }, ownerId);
}

async function resolveStoreContext(db: Prisma.TransactionClient, where: { liveId: string } | { projectId: string; ownerId?: string }, userId: string | null) {
  const requestedId = "liveId" in where ? where.liveId : undefined;
  const link = await db.storeLink.findFirst({
    where: requestedId ? { OR: [{ liveId: requestedId }, { unlistedId: requestedId }] } : where,
    include: { project: { select: {
      ...projectFields, slug: true,
      testerAccesses: { where: { userId: userId ?? "", revokedAt: { not: null } }, select: { id: true } },
    } } },
  });
  if (!link || link.status !== "ACTIVE" || !link.approvedAt || !(link.approvedBy || link.verifiedListing) ||
      !activeProject(link.project, link.ownerId) || link.project.testerAccesses.length) return null;
  const { projectId } = link;
  const publisher = userId === link.ownerId;
  // The permanent conversation URL is not the share link of an unlisted app.
  const shared = link.isPublic || (!!link.unlistedId && link.unlistedId === requestedId);
  const invited = !shared && !link.unlistedId && !publisher && !!userId && !!await db.storeInvite.findUnique({
    where: { projectId_claimedBy: { projectId, claimedBy: userId } }, select: { id: true },
  });
  if (!shared && !invited && !publisher) {
    if (!userId || !await db.storeThread.findFirst({ where: { projectId, userId }, select: { id: true } })) return null;
  }
  const age = Date.now() - link.checkedAt.getTime();
  if (age >= freshForMs || age < -30_000) return { stale: true, projectId } as const;
  const version = await db.storeVersion.findUnique({
    where: { projectId_versionCode: { projectId, versionCode: link.versionCode } },
  });
  if (!version || !await matchesProject(db, link.project, link.packageName, version.certificateSha256)) return null;
  const canSubmitFeedback = !!userId && !publisher && (shared || invited);
  return { stale: false, projectId, version, link, userId, publisher, canSubmitFeedback } as const;
}

// This channel never grants access to a beta or its APK.
export async function getStoreFeedbackAccess(db: Prisma.TransactionClient, projectId: string, sessionId: string | null) {
  const context = sessionId && await storeContext(db, { projectId }, sessionId);
  if (!context || context.stale) return { canDownload: false, canSubmitFeedback: false, canManageFeedback: false } as const;
  return {
    canDownload: false, canSubmitFeedback: context.canSubmitFeedback, canManageFeedback: context.publisher,
    observedVersionCode: context.version.versionCode,
  } as const;
}
