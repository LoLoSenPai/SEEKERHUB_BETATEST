import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { isTransactionConflict, isUniqueConstraintError } from "@/src/lib/prisma-errors";
import { isStoreImportEnabled } from "./enabled";
import { withVerifiedStore } from "./live";
import { allowedSession, publisherStoreContext } from "./policy";

const lifetime = 7 * 24 * 60 * 60_000;
const limit = 100;
const privateLink = { isPublic: false, unlistedId: null, status: "ACTIVE" } as const;
const conflict = () => new AppError("Store access changed. Reload and try again.", 409, "STORE_CONFLICT");
const unavailable = () => new AppError("This invitation is unavailable.", 404, "INVITE_UNAVAILABLE");
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const labelSchema = z.string().trim().min(1).max(60).refine(value => !value.includes("\0"));

export function isStoreInviteToken(token: string) {
  return typeof token === "string" && token.length === 43 && Buffer.from(token, "base64url").toString("base64url") === token;
}

async function manageInvite<T>(sessionId: string, projectId: string, revision: string,
  work: (tx: Prisma.TransactionClient) => Promise<T>) {
  if (!isStoreImportEnabled() || !projectId || !revision) throw unavailable();
  try {
    return await prisma.$transaction(async tx => {
      const ownerId = await allowedSession(tx, sessionId);
      const link = await tx.storeLink.findFirst({
        where: { projectId, ownerId, revision, ...privateLink }, select: { projectId: true },
      });
      // Managing a token grants no access. Never refresh (and rotate the revision)
      // here: even a stale listing must allow the owner to revoke an invitation.
      if (!link || !await publisherStoreContext(tx, projectId, ownerId)) throw conflict();
      return work(tx);
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (isTransactionConflict(error) || isUniqueConstraintError(error)) throw conflict();
    throw error;
  }
}

export async function createStoreInvite(sessionId: string, projectId: string, revision: string, label: string) {
  const note = labelSchema.parse(label);
  return manageInvite(sessionId, projectId, revision, async tx => {
    const now = new Date();
    await tx.storeInvite.deleteMany({
      where: { projectId, claimedBy: null, claimedAt: null, expiresAt: { lte: now } },
    });
    if (await tx.storeInvite.count({ where: { projectId } }) >= limit) {
      throw new AppError("Revoke an invitation before creating another.", 409, "STORE_INVITE_LIMIT");
    }
    const token = randomBytes(32).toString("base64url");
    await tx.storeInvite.create({
      data: { projectId, label: note, tokenHash: hash(token), expiresAt: new Date(now.getTime() + lifetime) },
      select: { id: true },
    });
    return { token };
  });
}

export async function revokeStoreInvite(sessionId: string, projectId: string, revision: string, inviteId: string) {
  const id = z.uuidv4().parse(inviteId);
  return manageInvite(sessionId, projectId, revision, async tx => {
    const removed = await tx.storeInvite.deleteMany({ where: { projectId, id } });
    if (removed.count !== 1) throw conflict();
  });
}

async function findInvitation(tx: Prisma.TransactionClient, sessionId: string, tokenHash: string) {
  const now = new Date();
  const session = await tx.session.findFirst({
    where: {
      id: sessionId, expiresAt: { gt: now }, impersonatedBy: null,
      user: { isAnonymous: false, builderProfile: { isNot: { status: "SUSPENDED" } } },
    },
    select: { userId: true },
  });
  if (!session) return null;
  const { userId } = session;
  const invite = await tx.storeInvite.findUnique({
    where: {
      tokenHash, link: {
        ...privateLink, ownerId: { not: userId },
        project: { deletedAt: null, betaSuspendedAt: null, owner: { builderProfile: { status: "ACTIVE" } } },
      },
      OR: [
        { claimedBy: userId, claimedAt: { not: null } },
        { claimedBy: null, claimedAt: null, expiresAt: { gt: now } },
      ],
    },
    select: { projectId: true, claimedAt: true, link: { select: { ownerId: true, listingName: true, packageName: true } } },
  });
  if (!invite) return null;
  const { projectId } = invite;
  const access = await tx.testerAccess.findUnique({
    where: { projectId_userId: { projectId, userId } }, select: { revokedAt: true },
  });
  if (access?.revokedAt) return null;
  return { ...invite, userId };
}

// A GET never claims the link or refreshes the Store. Only show the signed-in recipient the app identity.
export async function previewStoreInvite(sessionId: string, token: string) {
  if (!sessionId || !isStoreImportEnabled() || !isStoreInviteToken(token)) return null;
  const invite = await findInvitation(prisma, sessionId, hash(token));
  if (!invite) return null;
  const { listingName, packageName } = invite.link;
  return { name: listingName ?? packageName, packageName, accepted: !!invite.claimedAt };
}

export async function acceptStoreInvite(sessionId: string, token: string): Promise<{ liveId: string }> {
  if (!sessionId || !isStoreInviteToken(token)) throw unavailable();
  const tokenHash = hash(token);
  try {
    return await withVerifiedStore(async tx => {
      // This authorization runs again in a new transaction after any Store refresh.
      const invite = await findInvitation(tx, sessionId, tokenHash);
      if (!invite) return null;
      const { projectId, link, userId } = invite;
      // Verify the listing as its owner, but never run the claim as the owner.
      const ctx = await publisherStoreContext(tx, projectId, link.ownerId);
      if (!ctx || ctx.stale) return ctx;
      return { ...ctx, userId, publisher: false };
    }, async (tx, { projectId, userId, link }) => {
      if (!userId) throw unavailable();
      const existing = await tx.storeInvite.findUnique({
        where: { projectId_claimedBy: { projectId, claimedBy: userId } }, select: { id: true },
      });
      if (!existing) {
        const now = new Date();
        const claimed = await tx.storeInvite.updateMany({
          where: { projectId, tokenHash, claimedBy: null, claimedAt: null, expiresAt: { gt: now } },
          data: { claimedBy: userId, claimedAt: now },
        });
        if (claimed.count !== 1) throw unavailable();
      }
      return { liveId: link.liveId };
    }, true);
  } catch (error) {
    if (isUniqueConstraintError(error)) throw conflict();
    throw error;
  }
}
