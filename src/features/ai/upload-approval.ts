import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Prisma, ReleaseUploadSession } from "@prisma/client";
import { z } from "zod";
import { MAX_MEDIA_INPUT_BYTES, uploadMediaSchema } from "@/src/features/project-media/validation";
import { audienceFromPolicy, prepareBetaPublication, preparePublication } from "@/src/features/releases/release-wizard";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { betaDetailsSchema, createUploadSessionSchema } from "@/src/lib/validation";
import type { Grant as ConnectionGrant } from "./connections";

export type Grant = Pick<ConnectionGrant, "id" | "userId" | "projectId" | "mode"> & Partial<Pick<ConnectionGrant, "scopes">>;
const projectId = createUploadSessionSchema.shape.projectId;
const startInput = z.strictObject({
  projectId,
  fileName: z.string().max(255).regex(/^[^/\\\r\n]+\.apk$/i).refine(name => !name.includes("\0")),
  fileSize: z.number().int().positive(),
  changelog: z.string(),
  visibility: z.enum(["PRIVATE", "UNLISTED", "PUBLIC"]).default("PRIVATE"),
  requireLinkedWallet: z.boolean().default(false),
  requireVerifiedSeeker: z.boolean().default(false),
  maxUses: z.number().int().min(1).max(10_000).nullish(),
  expiresAt: z.iso.datetime({ offset: true }).nullish(),
  ...betaDetailsSchema.partial().shape,
});

export function checkScope(grant: Grant, requested: string) {
  if (grant.projectId !== null && grant.projectId !== requested) {
    throw new AppError("This grant does not cover the requested project.", 403, "PROJECT_SCOPE_MISMATCH");
  }
}

function apkBody(input: z.infer<typeof startInput>, fallback?: string | null) {
  const { projectId, fileName, fileSize, visibility, requireLinkedWallet, requireVerifiedSeeker } = input;
  const publisherName = input.publisherName ?? fallback;
  const link = { scope: "release" as const, limit: input.maxUses?.toString() ?? "", expiry: input.expiresAt ?? "" };
  try {
    const publication = visibility === "PRIVATE"
      ? preparePublication(input.changelog, {
        ...audienceFromPolicy(), requireWallet: requireLinkedWallet, requireSeeker: requireVerifiedSeeker,
      }, link, [])
      : prepareBetaPublication(input.changelog, {
        mode: visibility, link, category: input.category ?? "",
        publisherName: publisherName ?? "", testingFocus: input.testingFocus ?? "",
        audience: requireVerifiedSeeker ? "seeker" : requireLinkedWallet ? "wallet" : "android",
      });
    return {
      projectId, fileName, fileSize, contentType: "application/vnd.android.package-archive",
      // As on the web, only the inspected manifest determines the saved version.
      draft: { projectId, versionName: "manifest-source-of-truth", versionCode: 1, ...publication },
    };
  } catch (error) {
    // The wizard reports input errors as plain Errors, not API errors.
    throw new AppError(error instanceof Error ? error.message : "Invalid release draft.", 400, "INVALID_RELEASE_DRAFT");
  }
}

const sha256 = z.string().regex(/^[a-f0-9]{64}$/i).toLowerCase();
const basename = z.string().max(255).refine(name =>
  !/[\\/:\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name) && name.trim() === name);
const target = z.strictObject({ name: z.string(), packageName: z.string().nullable() });
const apkInput = startInput.extend({
  kind: z.literal("APK"), sha256, target: target.optional(),
  fileName: basename.pipe(startInput.shape.fileName),
});
const imageInput = uploadMediaSchema.extend({
  sha256, fileName: basename.pipe(z.string().regex(/^.+\.(png|jpe?g|webp)$/i)),
  fileSize: z.number().int().positive().max(MAX_MEDIA_INPUT_BYTES),
  target: target.extend({ mediaId: z.string().nullable(), position: z.number().int() }).optional(),
});
const reviewInput = z.discriminatedUnion("kind", [apkInput, imageInput]);
const denied = () => new AppError("A matching upload approval is required.", 403, "UPLOAD_APPROVAL_REQUIRED");
const stale = () => new AppError("The upload or its target changed. Request a new approval.", 409, "UPLOAD_APPROVAL_MISMATCH");

async function ownedApp(grant: Grant, id: string) {
  checkScope(grant, id);
  const app = await prisma.appProject.findFirst({
    where: { id, ownerId: grant.userId, deletedAt: null },
    select: { name: true, publisherName: true, androidPackageName: true },
  });
  if (!app) throw new AppError("Project not found.", 404, "PROJECT_NOT_FOUND");
  return app;
}

export async function prepareUpload(value: unknown, grant: Grant) {
  const input = startInput.parse(value);
  checkScope(grant, input.projectId);
  const app = input.visibility !== "PRIVATE" && input.publisherName === undefined
    ? await ownedApp(grant, input.projectId) : null;
  return apkBody(input, app?.publisherName);
}

async function mediaTarget(input: z.infer<typeof uploadMediaSchema>) {
  const { projectId, kind, replaceId } = input;
  const rows = await prisma.projectMedia.findMany({
    where: { projectId, kind, status: { in: ["READY", "PENDING"] }, deletedAt: null },
    select: { id: true, position: true, status: true },
  });
  // ICON and BANNER replace the existing slot even when replaceId was omitted.
  const current = rows.find(row => row.status === "READY" && (replaceId ? row.id === replaceId : kind !== "SCREENSHOT"));
  if (replaceId && !current) throw new AppError("Image not found.", 404, "MEDIA_NOT_FOUND");
  const position = current?.position ?? (kind === "SCREENSHOT"
    ? [0, 1, 2, 3, 4].find(slot => !rows.some(row => row.position === slot)) : 0);
  if (position === undefined) throw new AppError("Up to five screenshots are allowed.", 409, "MEDIA_SLOT_LIMIT");
  if (rows.some(row => row.position === position && row.status === "PENDING")) throw stale();
  return { mediaId: current?.id ?? null, position };
}

// Rebuild every field from the validated input and live target, never from JSONB key order.
export async function prepareUploadReview(value: unknown, grant: Grant) {
  if (grant.mode !== "ASK" || !grant.id) throw denied();
  const input = reviewInput.parse(value);
  const { projectId, fileName, fileSize, sha256, kind } = input;
  if (grant.scopes && !grant.scopes.includes(kind === "APK" ? "builds" : "images")) throw denied();
  const app = await ownedApp(grant, projectId);
  const target = { name: app.name, packageName: app.androidPackageName };
  const fields: Record<string, string> = {
    App: app.name, "Project ID": projectId, Package: app.androidPackageName ?? "Not set yet",
    File: fileName, Size: `${fileSize} bytes`, "SHA-256": sha256,
  };
  if (input.kind === "APK") {
    const { draft } = createUploadSessionSchema.parse(apkBody(input, app.publisherName));
    const { beta, maxUses, expiresAt } = draft.invitation!;
    const { requireLinkedWallet, requireVerifiedSeeker } = draft.accessPolicy;
    fields.Action = "Create an APK draft only. This does not publish the build.";
    fields.Visibility = input.visibility === "PUBLIC" ? "Public after moderator approval"
      : input.visibility === "UNLISTED" ? "Unlisted (anyone with the link)" : "Private (invitation only)";
    fields.Audience = requireVerifiedSeeker ? "Verified Seeker Genesis Token" : requireLinkedWallet ? "Linked wallet" : "No wallet needed";
    fields.Places = maxUses?.toString() ?? "Unlimited";
    fields.Deadline = expiresAt ?? "No expiry";
    fields["Release notes"] = draft.changelog;
    if (beta) {
      fields.Publisher = beta.publisherName;
      fields.Category = beta.category;
      fields["Testing focus"] = beta.testingFocus;
    }
    // Keep optional start_upload fields comparable even when a private draft ignores them.
    const publisherName = beta?.publisherName ?? input.publisherName;
    const category = beta?.category ?? input.category;
    const testingFocus = beta?.testingFocus ?? input.testingFocus;
    const data = {
      kind: input.kind, projectId, fileName, fileSize, sha256, target,
      changelog: draft.changelog, visibility: input.visibility, requireLinkedWallet, requireVerifiedSeeker,
      maxUses, expiresAt, ...(publisherName && { publisherName }), ...(category && { category }), ...(testingFocus && { testingFocus }),
    };
    return { data, fields };
  }
  const slot = await mediaTarget(input);
  fields.Action = "Update the app profile immediately";
  fields.Target = kind === "SCREENSHOT" ? `Screenshot #${slot.position + 1}` : kind === "ICON" ? "App icon" : "App banner";
  fields.Change = slot.mediaId ? `Replace image ${slot.mediaId}` : "Add a new image";
  const data = {
    kind: input.kind, projectId, fileName, fileSize, sha256, target: { ...target, ...slot },
    ...(input.replaceId && { replaceId: input.replaceId }),
  };
  return { data, fields };
}

function active(grant: Grant, projectId: string) {
  if (grant.mode !== "ASK" || !grant.id) throw denied();
  checkScope(grant, projectId);
  const now = new Date();
  return {
    connectionId: grant.id, tool: "prepare_upload", projectId, expiresAt: { gt: now },
    connection: {
      userId: grant.userId, mode: "ASK", projectId: grant.projectId, revokedAt: null, expiresAt: { gt: now },
    },
  };
}

async function approval(request: Request, grant: Grant, projectId: string) {
  const id = request.headers.get("X-SeekerHub-Approval");
  if (!id || !/^[\w-]{1,128}$/.test(id)) throw denied();
  const where = { id, status: "APPROVED", uploadSessionId: null };
  const action = await prisma.aiAction.findFirst({ where: { ...where, ...active(grant, projectId) } });
  if (!action) throw denied();
  const payload = reviewInput.parse(action.payload);
  if (payload.projectId !== projectId || !payload.target) throw denied();
  return {
    payload,
    async claim() {
      const claimed = await prisma.aiAction.updateMany({
        where: { ...where, ...active(grant, projectId), updatedAt: action.updatedAt, fingerprint: action.fingerprint },
        data: { status: "PROCESSING" },
      });
      if (claimed.count !== 1) throw denied();
      return id;
    },
  };
}

export async function failUpload(id: string) {
  await prisma.aiAction.updateMany({
    where: { id, status: "PROCESSING", uploadSessionId: null },
    data: { status: "FAILED", payload: {} },
  });
}

export async function claimApk(request: Request, value: unknown, grant: Grant) {
  const input = startInput.parse(value);
  const { payload, claim } = await approval(request, grant, input.projectId);
  if (payload.kind !== "APK") throw stale();
  const { data } = await prepareUploadReview({ ...input, kind: "APK", sha256: payload.sha256 }, grant);
  if (data.kind !== "APK" || !isDeepStrictEqual(data, payload)) throw stale();
  const body = createUploadSessionSchema.parse(apkBody(data));
  return { body, id: await claim() };
}

type ApkClaim = Awaited<ReturnType<typeof claimApk>>;

// Bind before returning the URL. A server-only draft marker also protects ASK sessions
// on the web/FULL paths, even if an action is later removed with its connection.
export async function bindApk(grant: Grant, { id, body }: ApkClaim, sessionId: string) {
  await prisma.$transaction(async tx => {
    const bound = await tx.aiAction.updateMany({
      where: { id, ...active(grant, body.projectId), status: "PROCESSING", uploadSessionId: null },
      data: { uploadSessionId: sessionId },
    });
    if (bound.count !== 1) throw denied();
    const marked = await tx.releaseUploadSession.updateMany({
      where: {
        id: sessionId, userId: grant.userId, projectId: body.projectId,
        completedAt: null, finalizingAt: null, reservationReleasedAt: null,
      },
      data: { draftJson: { ...body.draft, uploadApprovalId: id } },
    });
    if (marked.count !== 1) throw stale();
  });
}

function completion(id: string, grant: Grant, projectId: string, uploadSessionId: string | null) {
  return async (tx: Prisma.TransactionClient) => {
    const done = await tx.aiAction.updateMany({
      where: { id, ...active(grant, projectId), status: "PROCESSING", uploadSessionId },
      data: { status: "COMPLETED", payload: {} },
    });
    if (done.count !== 1) throw denied();
  };
}

type AppTarget = { name: string; androidPackageName: string | null };
function checkTarget(app: AppTarget, expected: z.infer<typeof target>) {
  if (app.name !== expected.name || app.androidPackageName !== expected.packageName) throw stale();
}

export async function sessionApproval(upload: ReleaseUploadSession & { project: AppTarget }, grant?: Grant) {
  const draft = upload.draftJson;
  const marker = draft && typeof draft === "object" && !Array.isArray(draft) ? draft.uploadApprovalId : undefined;
  if (!grant && marker === undefined) return;
  if (!grant || typeof marker !== "string" || grant.userId !== upload.userId) throw denied();
  const { id: uploadSessionId, projectId } = upload;
  const { expiresAt, ...connection } = active(grant, projectId);
  const where = { id: marker, uploadSessionId, ...connection };
  if (upload.completedAt) {
    // A replay can only read the already committed result, even after the approval expires.
    const action = await prisma.aiAction.findFirst({
      where: { ...where, status: "COMPLETED" }, select: { id: true },
    });
    if (!action) throw denied();
    return;
  }
  const action = await prisma.aiAction.findFirst({ where: { ...where, status: "PROCESSING", expiresAt } });
  if (!action) throw denied();
  const payload = apkInput.parse(action.payload);
  if (!payload.target || payload.projectId !== projectId || payload.fileName !== upload.originalFileName ||
      BigInt(payload.fileSize) !== upload.expectedSize) throw stale();
  const body = createUploadSessionSchema.parse(apkBody(payload));
  if (upload.contentType !== body.contentType ||
      !isDeepStrictEqual(draft, { ...body.draft, uploadApprovalId: marker })) throw stale();
  const expected = payload.target;
  checkTarget(upload.project, expected);
  return {
    id: marker, sha256: payload.sha256, expiresAt: action.expiresAt,
    checkProject: (app: AppTarget) => checkTarget(app, expected),
    complete: completion(marker, grant, projectId, uploadSessionId),
  };
}

export async function claimImage(request: Request, grant: Grant, input: z.infer<typeof uploadMediaSchema>) {
  const { payload, claim } = await approval(request, grant, input.projectId);
  if (payload.kind === "APK" || !payload.target || input.kind !== payload.kind || input.replaceId !== payload.replaceId) throw stale();
  const { data } = await prepareUploadReview(payload, grant);
  if (!isDeepStrictEqual(data, payload)) throw stale();
  const ext = payload.fileName.split(".").at(-1)!.toLowerCase();
  const mime = "image/" + (ext === "jpg" ? "jpeg" : ext);
  if (request.headers.get("content-type") !== mime || Number(request.headers.get("content-length")) !== payload.fileSize) throw stale();
  const id = await claim();
  return {
    id, target: payload.target,
    verify(body: Buffer) {
      const validType = mime === "image/png" ? body.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
        : mime === "image/jpeg" ? body.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))
        : body.toString("latin1", 0, 4) === "RIFF" && body.toString("latin1", 8, 12) === "WEBP";
      if (!validType || body.length !== payload.fileSize ||
          createHash("sha256").update(body).digest("hex") !== payload.sha256) throw stale();
    },
    complete: completion(id, grant, input.projectId, null),
  };
}
