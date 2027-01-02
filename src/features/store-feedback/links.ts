import { createHash, randomUUID } from "node:crypto";
import { Prisma, type StoreLink, type StoreLinkChallenge } from "@prisma/client";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { prisma } from "@/src/lib/db";
import { getServerEnv } from "@/src/lib/env";
import { reservedLiveId } from "./reserved-link";
import { AppError } from "@/src/lib/errors";
import { createProjectWithinQuota } from "@/src/lib/project-quota";
import { discoverStoreApps } from "./discovery";
import { activeProject, allowedSession, matchesProject, projectFields } from "./policy";
import { storeVisibility, type StoreVisibility } from "./visibility";
import { packageName, requireStoreVerification, storeIdentity, verifyStoreIdentity, type StoreEvidence } from "./verification";

const conflict = () => new AppError("Store identity or version changed. Review it again.", 409, "STORE_CONFLICT");
const forbidden = () => new AppError("Not authorized for this Store app.", 403, "STORE_FORBIDDEN");
const badProof = () => new AppError("Invalid or expired Store link signature.", 403, "STORE_PROOF_INVALID");
const unavailable = () => new AppError("Could not verify the Store listing. Try again later.", 503, "STORE_UNAVAILABLE");

async function atomic<T>(work: (tx: Prisma.TransactionClient) => Promise<T>) {
  try {
    return await prisma.$transaction(work, { isolationLevel: "Serializable" });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2025", "P2034"].includes(error.code)) {
      throw conflict();
    }
    throw error;
  }
}

function requireVisibility(visibility: StoreVisibility) {
  if (visibility === "PUBLIC" && !openBetasEnabled()) {
    throw new AppError("Explore is unavailable. You can still import privately.", 409, "STORE_PUBLIC_DISABLED");
  }
}

function shareFields(visibility: StoreVisibility) {
  return { isPublic: visibility === "PUBLIC", unlistedId: visibility === "UNLISTED" ? randomUUID() : null };
}

const statement = {
  PRIVATE: "Link my published app to SeekerHub for private feedback only. New reports require an invitation.",
  UNLISTED: "Link my published app to SeekerHub for unlisted feedback. Anyone with the link can open the page. Keep it out of Explore.",
  PUBLIC: "Link my published app to SeekerHub and list its feedback page publicly in Explore if verified now. Conversations stay private.",
};

function messageFor(record: StoreLinkChallenge, sessionId: string, pkg: string, visibility: StoreVisibility = "PRIVATE") {
  requireVisibility(visibility);
  const sessionBinding = createHash("sha256").update(record.nonce).update(sessionId).digest("hex");
  return [
    statement[visibility],
    "This does not authorize APK distribution, a transaction or a payment.",
    "Origin: " + new URL(getServerEnv().BETTER_AUTH_URL).origin,
    "Network: Solana mainnet",
    "Publisher account: " + record.ownerId,
    "Project: " + record.projectId,
    "App NFT: " + record.appMint,
    "Android package: " + pkg,
    "Wallet: " + record.wallet,
    "Session binding: " + sessionBinding,
    "Nonce: " + record.nonce,
    "Expires: " + record.expiresAt.toISOString(),
  ].join("\n");
}

type LinkRequest = { projectId: string; wallet: string; appMint: string; packageName: string; visibility?: StoreVisibility };

export async function beginStoreLink(sessionId: string, input: LinkRequest) {
  requireStoreVerification();
  const identity = storeIdentity.parse({ wallet: input.wallet, appMint: input.appMint });
  const pkg = packageName.parse(input.packageName);
  return atomic(async (tx) => {
    const ownerId = await allowedSession(tx, sessionId);
    const project = await tx.appProject.findUnique({
      where: { id: input.projectId }, select: { ...projectFields, storeLink: true },
    });
    if (!activeProject(project, ownerId)) throw forbidden();
    if (project.androidPackageName && project.androidPackageName !== pkg) throw conflict();
    const prior = project.storeLink;
    if (prior && (prior.status === "ACTIVE" || prior.ownerId !== ownerId ||
        prior.appMint !== identity.appMint || prior.packageName !== pkg)) throw conflict();
    const data = {
      projectId: project.id, ownerId, ...identity, nonce: randomUUID(), expiresAt: new Date(Date.now() + 300_000),
    };
    await tx.storeLinkChallenge.upsert({ where: { projectId: project.id }, create: data, update: data });
    return { nonce: data.nonce, message: messageFor(data, sessionId, pkg, input.visibility) };
  });
}

function versionKey(projectId: string, versionCode: number) {
  return { projectId_versionCode: { projectId, versionCode } };
}

async function observe(tx: Prisma.TransactionClient, projectId: string, data: StoreEvidence) {
  const { versionCode, versionName, apkSha256, certificateSha256, listingMint, checkedAt } = data;
  // A new listing NFT can describe the same binary; never replace the manifest.
  await tx.storeVersion.upsert({
    where: versionKey(projectId, versionCode),
    create: { projectId, versionCode, versionName, apkSha256, certificateSha256, listingMint,
      firstSeenAt: checkedAt, lastSeenAt: checkedAt },
    update: { listingMint, lastSeenAt: checkedAt },
  });
}

async function consistentManifest(tx: Prisma.TransactionClient, projectId: string, data: StoreEvidence) {
  const last = await tx.storeVersion.findFirst({ where: { projectId }, orderBy: { versionCode: "desc" } });
  if (!last) return true;
  return last.certificateSha256 === data.certificateSha256 && (last.versionCode < data.versionCode ||
    (last.versionCode === data.versionCode && last.apkSha256 === data.apkSha256 && last.versionName === data.versionName));
}

async function checkSignature(sessionId: string, challenge: StoreLinkChallenge, pkg: string, signature: string, visibility?: StoreVisibility) {
  if (challenge.expiresAt <= new Date() ||
      challenge.ownerId !== await allowedSession(prisma, sessionId)) throw badProof();
  const message = messageFor(challenge, sessionId, pkg, visibility);
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)) throw badProof();
  const bytes = bs58.decode(signature);
  if (bytes.length !== nacl.sign.signatureLength ||
      !nacl.sign.detached.verify(new TextEncoder().encode(message), bytes, bs58.decode(challenge.wallet))) throw badProof();

  const { appMint, wallet } = challenge;
  const result = await verifyStoreIdentity({ appMint, wallet });
  if (!result.ok) {
    if (result.reason === "UNAVAILABLE") throw unavailable();
    if (result.reason === "NOT_LISTED") throw new AppError("This app is not listed on the Store.", 409, "STORE_NOT_LISTED");
    throw forbidden();
  }
  if (result.evidence.packageName !== pkg) throw conflict();
  return result.evidence;
}

function listingFields({ verifiedListing, listingName, listing }: StoreEvidence) {
  // An absent snapshot means unavailable, not that the publisher removed all media.
  return {
    verifiedListing: !!verifiedListing,
    listingName,
    ...(listing && {
      listingDescription: listing.description, listingIcon: listing.icon,
      listingBanner: listing.banner, listingScreenshots: listing.screenshots,
    }),
  };
}

async function recordRequest(tx: Prisma.TransactionClient, projectId: string, ownerId: string,
  data: StoreEvidence, requested: StoreVisibility = "PRIVATE", previous?: StoreLink | null) {
  // The caller already checked the project, owner, mint, package and signer.
  // Never let resubmission or withdrawal erase an adverse decision or transfer old conversations.
  const needsReview = previous && (previous.reason !== null || previous.status === "SUSPENDED" ||
    previous.wallet !== data.wallet || previous.authority !== data.authority);
  const prior = !needsReview && previous?.status === "REVOKED" && previous.approvedBy ? previous : null;
  const active = !needsReview && (data.verifiedListing || !!prior);
  // Never save a deferred opt-in to a share link or Explore.
  const visibility = active ? requested : "PRIVATE";
  requireVisibility(visibility);
  const fields = {
    ownerId, appMint: data.appMint, wallet: data.wallet, packageName: data.packageName,
    authority: data.authority, versionCode: data.versionCode, checkedAt: data.checkedAt,
    revision: data.requestId, ...shareFields(visibility), ...listingFields(data),
    status: active ? "ACTIVE" as const : "PENDING" as const,
    approvedBy: prior?.approvedBy ?? null, approvedAt: prior?.approvedAt ?? (active ? new Date() : null),
    reason: needsReview ? "REVIEW_REQUIRED" : null,
  };
  const link = await tx.storeLink.upsert({
    where: { projectId },
    create: { projectId, liveId: reservedLiveId(projectId), ...fields },
    update: fields, // Preserve previously issued URLs, including legacy UUIDv4 links.
  });
  await observe(tx, projectId, data);
  await tx.auditLog.create({ data: {
    actorUserId: ownerId, action: active ? "store.link.verified" : "store.link.requested",
    targetType: "AppProject", targetId: projectId,
  } });
  if (visibility !== "PRIVATE") await tx.auditLog.create({ data: {
    actorUserId: ownerId, action: "store.live." + visibility.toLowerCase(), targetType: "AppProject", targetId: projectId,
  } });
  return link;
}

export async function submitStoreLink(sessionId: string, input: {
  projectId: string; packageName: string; nonce: string; signature: string; visibility?: StoreVisibility;
}) {
  const { projectId, nonce, signature } = input;
  const pkg = packageName.parse(input.packageName);
  const challenge = await prisma.storeLinkChallenge.findUnique({ where: { projectId } });
  if (!challenge || challenge.nonce !== nonce) throw badProof();
  const { ownerId, appMint } = challenge;
  const data = await checkSignature(sessionId, challenge, pkg, signature, input.visibility);
  return atomic(async (tx) => {
    const project = await tx.appProject.findUnique({ where: { id: projectId }, select: { ...projectFields, storeLink: true } });
    if (!activeProject(project, ownerId) || ownerId !== await allowedSession(tx, sessionId)) throw forbidden();
    const consumed = await tx.storeLinkChallenge.deleteMany({ where: { projectId, nonce, expiresAt: { gt: new Date() } } });
    if (consumed.count !== 1) throw badProof();
    const prior = project.storeLink;
    if (data.packageName !== pkg || prior?.status === "ACTIVE" ||
        (prior && (prior.ownerId !== ownerId || prior.appMint !== appMint || prior.packageName !== pkg)) ||
        !await matchesProject(tx, project, pkg, data.certificateSha256) || !await consistentManifest(tx, projectId, data)) {
      throw conflict();
    }
    return recordRequest(tx, projectId, ownerId, data, input.visibility, prior);
  });
}

const newProject = "Create a new project for this package";

async function requireNewPackage(db: Prisma.TransactionClient, ownerId: string, pkg: string, appMint: string) {
  const match = await db.appProject.findFirst({
    where: { ownerId, OR: [{ androidPackageName: pkg }, { storeLink: { OR: [{ packageName: pkg }, { appMint }] } }] },
    select: { id: true },
  });
  if (match) throw new AppError("You already have a project for this app. Open it or restore it from trash.", 409, "STORE_DUPLICATE");
}

export async function beginStoreImport(sessionId: string, input: Omit<LinkRequest, "projectId">) {
  requireVisibility(input.visibility ?? "PRIVATE");
  const ownerId = await allowedSession(prisma, sessionId);
  const { wallet, appMint } = storeIdentity.parse({ wallet: input.wallet, appMint: input.appMint });
  const pkg = packageName.parse(input.packageName);
  await requireNewPackage(prisma, ownerId, pkg, appMint);
  // Only accept profile text from the server, not from the candidate rendered in the browser.
  const { apps } = await discoverStoreApps({ wallet, appMint });
  const app = apps[0];
  if (!app || app.packageName !== pkg) throw conflict();
  const data = {
    ...app, wallet, ownerId, sessionId, nonce: randomUUID(), expiresAt: new Date(Date.now() + 300_000),
    name: app.name.length < 2 ? pkg.slice(0, 80) : app.name,
  };
  await prisma.storeImportIntent.upsert({ where: { sessionId }, create: data, update: data });
  return {
    message: messageFor({ ...data, projectId: newProject }, sessionId, pkg, input.visibility), nonce: data.nonce,
    name: data.name, description: data.description,
  };
}

export async function submitStoreImport(sessionId: string, input: { nonce: string; signature: string; visibility?: StoreVisibility }) {
  const intent = await prisma.storeImportIntent.findUnique({ where: { sessionId } });
  if (!intent || intent.nonce !== input.nonce) throw badProof();
  const { ownerId, packageName: pkg, appMint } = intent;
  const data = await checkSignature(sessionId, { ...intent, projectId: newProject }, pkg, input.signature, input.visibility);
  const created = await createProjectWithinQuota({
    userId: ownerId, name: intent.name, description: intent.description,
    async onCreate(tx, project) {
      if (await allowedSession(tx, sessionId) !== ownerId) throw forbidden();
      const consumed = await tx.storeImportIntent.deleteMany({
        where: { sessionId, nonce: input.nonce, expiresAt: { gt: new Date() } },
      });
      if (consumed.count !== 1) throw badProof();
      await requireNewPackage(tx, ownerId, pkg, appMint);
      const current = await tx.appProject.findUnique({ where: { id: project.id }, select: projectFields });
      if (!activeProject(current, ownerId) || !await matchesProject(tx, current, pkg, data.certificateSha256)) throw conflict();
      await tx.appProject.update({ where: { id: project.id }, data: { androidPackageName: pkg } });
      await recordRequest(tx, project.id, ownerId, data, input.visibility);
    },
  });
  return { slug: created.slug, projectId: created.id };
}

export async function revokeStoreLink(sessionId: string, projectId: string, revision?: string) {
  return atomic(async (tx) => {
    const ownerId = await allowedSession(tx, sessionId);
    const project = await tx.appProject.findUnique({ where: { id: projectId }, select: { ownerId: true } });
    if (project?.ownerId !== ownerId) throw forbidden();
    await tx.storeLinkChallenge.deleteMany({ where: { projectId } });
    const updated = await tx.storeLink.updateMany({
      where: { projectId, ownerId, revision, status: { in: ["ACTIVE", "PENDING"] } },
      data: { status: "REVOKED", ...shareFields("PRIVATE"), revision: randomUUID() },
    });
    if (revision && !updated.count) throw conflict();
    if (updated.count) await tx.storeInvite.deleteMany({ where: { projectId } });
    if (updated.count) await tx.auditLog.create({ data: {
      actorUserId: ownerId, action: "store.link.revoked", targetType: "AppProject", targetId: projectId,
    } });
  });
}

// The reviewer must independently check the association, not just the name or media.
// A reviewed revision can never approve a different version or a replacement request.
export function approveStoreLink(adminSessionId: string, projectId: string, revision: string) {
  return recheck(projectId, { adminSessionId, revision });
}

export function refreshStoreLink(projectId: string) {
  return recheck(projectId);
}

export async function refreshStoreMetadata(sessionId: string, projectId: string, revision: string) {
  const ownerId = await allowedSession(prisma, sessionId);
  const { status } = await recheck(projectId, undefined, { sessionId, ownerId, revision });
  return { status };
}

export async function setStoreVisibility(sessionId: string, projectId: string, revision: string, visibility: StoreVisibility | "ROTATE") {
  const ownerId = await allowedSession(prisma, sessionId);
  const where = { projectId, revision, ownerId, project: { ownerId }, status: "ACTIVE" as const };
  const link = await prisma.storeLink.findFirst({ where, select: { isPublic: true, unlistedId: true } });
  if (!link || storeVisibility(link) === visibility || (visibility === "ROTATE" && !link.unlistedId)) throw conflict();
  if (visibility === "PUBLIC" || (visibility === "UNLISTED" && !link.isPublic)) {
    requireVisibility(visibility);
    const result = await recheck(projectId, undefined, { sessionId, ownerId, revision, visibility });
    if (storeVisibility(result) !== visibility) throw conflict();
    return;
  }
  // Restricting access or replacing a leaked URL must work even during a Store outage.
  await atomic(async tx => {
    if (await allowedSession(tx, sessionId) !== ownerId) throw forbidden();
    const changed = await tx.storeLink.updateMany({
      where, data: { ...shareFields(visibility === "ROTATE" ? "UNLISTED" : visibility), revision: randomUUID() },
    });
    if (!changed.count) throw conflict();
    await tx.auditLog.create({ data: {
      actorUserId: ownerId, action: "store.live." + visibility.toLowerCase(), targetType: "AppProject", targetId: projectId,
    } });
  });
}

async function recheck(projectId: string, review?: { adminSessionId: string; revision: string },
  builder?: { sessionId: string; ownerId: string; revision: string; visibility?: "PUBLIC" | "UNLISTED" }) {
  const visibility = builder?.visibility;
  const reviewerId = review ? await allowedSession(prisma, review.adminSessionId, true) : null;
  const link = await prisma.storeLink.findUnique({ where: { projectId } });
  if (builder && (link?.ownerId !== builder.ownerId || link.revision !== builder.revision)) throw conflict();
  if (reviewerId && reviewerId === link?.ownerId) throw forbidden();
  if (!link || (review ? link.status !== "PENDING" || link.revision !== review.revision : link.status !== "ACTIVE")) {
    throw conflict();
  }
  const current = await prisma.storeVersion.findUnique({ where: versionKey(projectId, link.versionCode) });
  if (!current) throw conflict();
  // Never hold a PostgreSQL connection while reading the remote catalog.
  const result = await verifyStoreIdentity({ appMint: link.appMint, wallet: link.wallet });
  if (!result.ok && result.reason === "UNAVAILABLE") throw unavailable();
  return atomic(async (tx) => {
    const reviewer = review ? await allowedSession(tx, review.adminSessionId, true) : null;
    if (builder && await allowedSession(tx, builder.sessionId) !== link.ownerId) throw forbidden();
    const where = { projectId, revision: link.revision, status: link.status };
    const audit = async (action: "store.link.approved" | "store.link.suspended" | "store.link.revised", reason: string | null) => {
      if (reviewer) await tx.auditLog.create({ data: {
        actorUserId: reviewer, action,
        targetType: "AppProject", targetId: projectId, metadataJson: { revision: link.revision, reason },
      } });
    };
    const suspend = async (reason: string) => {
      const suspended = await tx.storeLink.update({
        where, data: { status: "SUSPENDED", ...shareFields("PRIVATE"), reason, revision: randomUUID() },
      });
      await tx.storeInvite.deleteMany({ where: { projectId } });
      await audit("store.link.suspended", reason);
      return suspended;
    };
    if (!result.ok) return suspend(result.reason);
    const data = result.evidence;
    if (!review && data.authority !== link.authority) return suspend("AUTHORITY_CHANGED");
    if (!review && !link.approvedBy && !data.verifiedListing) return suspend("LISTING_UNCONFIRMED");
    const project = await tx.appProject.findUnique({ where: { id: projectId }, select: projectFields });
    if (!activeProject(project, link.ownerId) || link.packageName !== data.packageName ||
        !await matchesProject(tx, project, data.packageName, data.certificateSha256) ||
        !await consistentManifest(tx, projectId, data)) return suspend("IDENTITY_CONFLICT");
    if (review && link.authority !== data.authority) throw conflict();
    // The reviewer confirmed the previous evidence, not the updated listing.
    const revised = review && (link.versionCode !== data.versionCode || current.listingMint !== data.listingMint);
    const updated = await tx.storeLink.update({
      where, data: {
        versionCode: data.versionCode, checkedAt: data.checkedAt,
        revision: data.requestId, ...listingFields(data),
        ...(revised ? {
          status: "PENDING" as const, isPublic: false, approvedAt: null, approvedBy: null,
        } : {
          status: "ACTIVE" as const, reason: null,
          ...(reviewer && { approvedAt: new Date(), approvedBy: reviewer }),
          ...(visibility && shareFields(visibility)),
        }),
      },
    });
    await observe(tx, projectId, data);
    if (visibility) {
      await tx.storeInvite.deleteMany({ where: { projectId } });
      await tx.auditLog.create({ data: {
        actorUserId: link.ownerId, action: "store.live." + visibility.toLowerCase(), targetType: "AppProject", targetId: projectId,
      } });
    }
    await audit(revised ? "store.link.revised" : "store.link.approved", null);
    return updated;
  });
}
