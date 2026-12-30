import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/src/lib/db";
import { getServerEnv } from "@/src/lib/env";
import { AppError } from "@/src/lib/errors";
import { consumeRateLimit } from "@/src/lib/rate-limit";
import { requireBuilderApiSession } from "@/src/lib/session";
import { needsAccountEmail } from "@/src/lib/workspace";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { allowed, isStoreAction, modeScopes, permissions, readTools, storeReads, type Permission } from "./permissions";

export type Grant = { id: string; userId: string; projectId: string | null; mode: string; scopes: string[]; expiresAt: Date };
export const grantFields = { id: true, userId: true, projectId: true, mode: true, scopes: true, expiresAt: true } as const;

export const origin = () => new URL(getServerEnv().BETTER_AUTH_URL).origin;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
export const denied = () => new AppError("This connection does not allow that action.", 403, "ACCESS_DENIED");

export async function browserOwner(request: Request) {
  if (request.headers.has("authorization") || request.headers.get("origin") !== origin() ||
      request.headers.get("sec-fetch-site") === "cross-site" ||
      request.headers.get("content-type")?.split(";")[0] !== "application/json") throw denied();
  const { user } = await requireBuilderApiSession(request);
  if (needsAccountEmail(user.email)) throw denied();
  return user.id;
}

const baseInput = z.strictObject({
  name: z.string().trim().min(1).max(64),
  projectId: z.string().cuid().nullable(),
  days: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]),
});
const modeInput = baseInput.extend({ includeStore: z.literal(true).optional() });
export const connectionInput = z.union([
  modeInput.extend({ mode: z.literal("FULL"), confirmFull: z.literal(true) }),
  modeInput.extend({ mode: z.enum(["READ_ONLY", "ASK"]) }),
  // An older dashboard can still request custom scopes, never automatic execution.
  baseInput.extend({
    scopes: z.array(z.enum(Object.keys(permissions) as [Permission, ...Permission[]])).max(Object.keys(permissions).length),
  }),
]);

export async function issueConnection(userId: string, input: unknown) {
  const parsed = connectionInput.parse(input);
  const { name, projectId, days } = parsed;
  const mode = "mode" in parsed ? parsed.mode : "LEGACY";
  const scopes: string[] = "scopes" in parsed ? parsed.scopes : modeScopes(parsed.mode);
  if ("includeStore" in parsed && parsed.includeStore) {
    if (!isStoreImportEnabled()) throw denied();
    scopes.push("store");
  }
  if ((scopes.includes("screenshots") || scopes.includes("replies")) && !scopes.includes("feedback")) {
    throw new AppError("Select feedback access first.");
  }
  if (projectId && !await prisma.appProject.findFirst({
    where: { id: projectId, ownerId: userId, deletedAt: null }, select: { id: true },
  })) throw denied();
  const token = "sh_ai_" + randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + days * 86_400_000);
  const id = await prisma.$transaction(async tx => {
    const { id } = await tx.aiConnection.create({
      data: { userId, projectId, name, mode, tokenHash: digest(token), expiresAt, scopes: [...new Set(scopes)] },
      select: { id: true },
    });
    await tx.auditLog.create({ data: {
      actorUserId: userId, action: "ai.connected", targetType: "AiConnection", targetId: id,
      metadataJson: { projectId, mode, scopes, days },
    } });
    return id;
  });
  return { id, token, expiresAt };
}

export async function revokeConnection(userId: string, id: string) {
  await prisma.$transaction(async tx => {
    const result = await tx.aiConnection.updateMany({ where: { id, userId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!result.count) throw denied();
    await tx.aiAction.updateMany({ where: { connectionId: id, status: { in: ["PENDING", "APPROVED", "QUEUED"] } }, data: { status: "CANCELLED", payload: {} } });
    await tx.auditLog.create({ data: { actorUserId: userId, action: "ai.revoked", targetType: "AiConnection", targetId: id } });
  });
}

export function activeConnection() {
  return {
    revokedAt: null, expiresAt: { gt: new Date() },
    user: { isAnonymous: false, emailVerified: true, builderProfile: { status: "ACTIVE" as const } },
    OR: [{ projectId: null }, { project: { deletedAt: null } }],
  };
}

export async function authenticate(request: Request, tool: string): Promise<Grant> {
  const token = /^Bearer (sh_ai_[A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  const invalid = new AppError("Connect with a valid SeekerHub token.", 401, "INVALID_CONNECTION");
  if (!token) throw invalid;
  const grant = await prisma.aiConnection.findFirst({
    where: { tokenHash: digest(token), ...activeConnection() },
    select: { ...grantFields, lastUsedAt: true, user: { select: { email: true } }, project: { select: { ownerId: true } } },
  });
  if (!grant || needsAccountEmail(grant.user.email) || (grant.project && grant.project.ownerId !== grant.userId)) throw invalid;
  const { id, userId, projectId, scopes, mode, expiresAt } = grant;
  if (!["LEGACY", "READ_ONLY", "ASK", "FULL"].includes(mode)) throw invalid;
  if (tool === "prepare_upload" && mode !== "ASK") throw denied();
  if ((isStoreAction(tool) || storeReads.includes(tool)) && (mode === "LEGACY" || !isStoreImportEnabled())) throw denied();
  if (!allowed(tool, scopes, projectId)) throw denied();
  if (!readTools.includes(tool) && tool !== "get_action" && tool !== "get_connection") {
    if (mode === "READ_ONLY") throw denied();
    if (mode === "FULL" && request.headers.get("x-seekerhub-client") !== "2") {
      throw new AppError("Update the SeekerHub connector before using Full Access.", 409, "CLIENT_UPDATE_REQUIRED");
    }
  }
  await consumeRateLimit({ request, action: "ai.call", userId, limit: 90, windowMs: 60_000 });
  if (!grant.lastUsedAt || grant.lastUsedAt.getTime() < Date.now() - 300_000) {
    await prisma.aiConnection.updateMany({ where: { id, revokedAt: null }, data: { lastUsedAt: new Date() } });
  }
  return { id, userId, projectId, mode, scopes, expiresAt };
}
