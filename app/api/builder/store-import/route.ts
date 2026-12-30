import { z } from "zod";
import { readBoundedJson } from "@/src/lib/bounded-json";
import { getServerEnv } from "@/src/lib/env";
import { AppError, apiError } from "@/src/lib/errors";
import { consumeRateLimit } from "@/src/lib/rate-limit";
import { requireBuilderApiSession } from "@/src/lib/session";
import { needsAccountEmail } from "@/src/lib/workspace";
import { discoverStoreApps, lookup } from "@/src/features/store-feedback/discovery";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { createStoreInvite, revokeStoreInvite } from "@/src/features/store-feedback/invitations";
import { storeVisibilities, storeVisibility } from "@/src/features/store-feedback/visibility";
import { beginStoreImport, beginStoreLink, refreshStoreMetadata, revokeStoreLink, setStoreVisibility, submitStoreImport, submitStoreLink } from "@/src/features/store-feedback/links";
import { allowedSession } from "@/src/features/store-feedback/policy";
import { packageName, storeIdentity } from "@/src/features/store-feedback/verification";
import { prisma } from "@/src/lib/db";

export const maxDuration = 75;

const project = z.string().min(1).max(128);
const target = { projectId: project, revision: z.uuidv4() };
const visibility = z.enum(storeVisibilities);
const input = z.discriminatedUnion("action", [
  lookup.extend({ action: z.literal("search") }),
  storeIdentity.extend({ action: z.literal("prepare"), projectId: project.nullable(), packageName, visibility }),
  z.strictObject({
    action: z.literal("submit"), projectId: project.nullable(), packageName, nonce: z.uuidv4(),
    signature: z.string().min(64).max(88), visibility,
  }),
  z.strictObject({ action: z.literal("unlink"), ...target }),
  z.strictObject({ action: z.literal("refresh"), ...target }),
  z.strictObject({ action: z.literal("visibility"), ...target, visibility }),
  z.strictObject({ action: z.literal("rotate"), ...target }),
  z.strictObject({ action: z.literal("invite"), ...target, label: z.string().trim().min(1).max(60) }),
  z.strictObject({ action: z.literal("revokeInvite"), ...target, inviteId: z.uuidv4() }),
]);

async function handle(request: Request) {
  if (!isStoreImportEnabled()) throw new AppError("Store imports are not available.", 404, "STORE_DISABLED");
  if (request.headers.has("authorization") || request.headers.get("origin") !== new URL(getServerEnv().BETTER_AUTH_URL).origin ||
      request.headers.get("sec-fetch-site") === "cross-site" ||
      request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    throw new AppError("Use the publisher dashboard.", 403, "STORE_FORBIDDEN");
  }
  const { session, user } = await requireBuilderApiSession(request);
  if (needsAccountEmail(user.email) || await allowedSession(prisma, session.id) !== user.id) {
    throw new AppError("Use an active publisher account.", 403, "STORE_FORBIDDEN");
  }
  const body = input.parse(await readBoundedJson(request, 2048));
  await consumeRateLimit({ request, action: "store." + body.action, userId: user.id, limit: 12, windowMs: 600_000 });
  switch (body.action) {
    case "search":
      return discoverStoreApps({ wallet: body.wallet, appMint: body.appMint });
    case "prepare":
      return body.projectId === null ? beginStoreImport(session.id, body) :
        beginStoreLink(session.id, { ...body, projectId: body.projectId });
    case "submit": {
      const { projectId } = body.projectId === null ? await submitStoreImport(session.id, body) :
        await submitStoreLink(session.id, { ...body, projectId: body.projectId });
      const link = await prisma.storeLink.findFirstOrThrow({
        where: { projectId, ownerId: user.id, project: { ownerId: user.id, deletedAt: null } },
        select: { project: { select: { slug: true } }, status: true, isPublic: true, unlistedId: true },
      });
      return { slug: link.project.slug, status: link.status, isPublic: link.isPublic, visibility: storeVisibility(link) };
    }
    case "refresh":
      return refreshStoreMetadata(session.id, body.projectId, body.revision);
    case "unlink":
      await revokeStoreLink(session.id, body.projectId, body.revision);
      return { unlinked: true };
    case "visibility":
      await setStoreVisibility(session.id, body.projectId, body.revision, body.visibility);
      return { visibility: body.visibility };
    case "rotate":
      await setStoreVisibility(session.id, body.projectId, body.revision, "ROTATE");
      return { rotated: true };
    case "invite":
      return createStoreInvite(session.id, body.projectId, body.revision, body.label);
    case "revokeInvite":
      await revokeStoreInvite(session.id, body.projectId, body.revision, body.inviteId);
      return { revoked: true };
  }
}

export async function POST(request: Request) {
  try {
    return Response.json(await handle(request), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error, "Unable to complete the import. Check My apps before trying again.");
  }
}
