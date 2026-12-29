import { z } from "zod";
import { checkMediaOwner } from "@/src/features/project-media/http";
import { mediaUploadParams, uploadProjectMedia } from "@/src/features/project-media/upload";
import { finalizeReleaseUpload } from "@/src/features/releases/finalize-upload";
import { audienceFromPolicy, prepareBetaPublication, preparePublication } from "@/src/features/releases/release-wizard";
import { startReleaseUpload } from "@/src/features/releases/start-upload";
import { prisma } from "@/src/lib/db";
import { apiError, AppError } from "@/src/lib/errors";
import { betaDetailsSchema, createUploadSessionSchema, finalizeUploadSchema } from "@/src/lib/validation";

type Grant = { userId: string; projectId: string | null };
const projectId = createUploadSessionSchema.shape.projectId;
const finalizeInput = finalizeUploadSchema.extend({ projectId }).strict();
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

function checkScope(grant: Grant, requested: string) {
  if (grant.projectId !== null && grant.projectId !== requested) {
    throw new AppError("This grant does not cover the requested project.", 403, "PROJECT_SCOPE_MISMATCH");
  }
}

async function prepareUpload(value: unknown, grant: Grant) {
  const input = startInput.parse(value);
  const { projectId, fileName, fileSize, visibility, requireLinkedWallet, requireVerifiedSeeker } = input;
  checkScope(grant, projectId);

  let publisherName = input.publisherName;
  if (visibility !== "PRIVATE" && publisherName === undefined) {
    const project = await prisma.appProject.findFirst({
      where: { id: projectId, ownerId: grant.userId, deletedAt: null },
      select: { publisherName: true },
    });
    if (!project) throw new AppError("Project not found.", 404, "PROJECT_NOT_FOUND");
    publisherName = project.publisherName ?? "";
  }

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

function json(data: unknown) {
  return Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
}

// Authentication and tool permissions belong to the MCP router. Never read identity from the request.
export async function aiUpload(tool: string, request: Request, grant: Grant): Promise<Response> {
  try {
    switch (tool) {
      case "start_upload": {
        const { sessionId, uploadUrl } = await startReleaseUpload(request, grant.userId, value => prepareUpload(value, grant));
        return json({ sessionId, uploadUrl });
      }
      case "finalize_upload": {
        const { projectId, sessionId } = finalizeInput.parse(await request.json().catch(() => null));
        checkScope(grant, projectId);
        const { releaseId, metadata } = await finalizeReleaseUpload(grant.userId, sessionId, projectId);
        const { versionName, versionCode, packageName } = metadata;
        return json({ projectId, releaseId, versionName, versionCode, packageName });
      }
      case "upload_image": {
        const input = mediaUploadParams(request);
        checkScope(grant, input.projectId);
        await checkMediaOwner(request, grant.userId, input.projectId, true);
        const { id, kind, position, width, height } = await uploadProjectMedia(request, grant.userId, input);
        return json({ projectId: input.projectId, mediaId: id, kind, position, width, height });
      }
      default:
        throw new AppError("Unknown upload tool.", 404, "UNKNOWN_TOOL");
    }
  } catch (error) {
    if (error instanceof z.ZodError) return apiError(new AppError("Invalid upload request.", 400, "VALIDATION_ERROR"));
    return apiError(error, "Unable to complete upload.");
  }
}
