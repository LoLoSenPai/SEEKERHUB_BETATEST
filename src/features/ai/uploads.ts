import { z } from "zod";
import { checkMediaOwner } from "@/src/features/project-media/http";
import { mediaUploadParams, uploadProjectMedia } from "@/src/features/project-media/upload";
import { finalizeReleaseUpload } from "@/src/features/releases/finalize-upload";
import { startReleaseUpload } from "@/src/features/releases/start-upload";
import { apiError, AppError } from "@/src/lib/errors";
import { logger } from "@/src/lib/logger";
import { createUploadSessionSchema, finalizeUploadSchema } from "@/src/lib/validation";
import { bindApk, checkScope, claimApk, claimImage, failUpload, prepareUpload, type Grant } from "./upload-approval";

const projectId = createUploadSessionSchema.shape.projectId;
const finalizeInput = finalizeUploadSchema.extend({ projectId }).strict();

function json(data: unknown) {
  return Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
}

// Authentication and tool permissions belong to the MCP router. Never read identity from the request.
export async function aiUpload(tool: string, request: Request, grant: Grant): Promise<Response> {
  let claimed: { id: string } | undefined;
  try {
    const ask = grant.mode === "ASK";
    if (!ask && grant.mode !== "LEGACY" && grant.mode !== "FULL") {
      throw new AppError("This connection does not allow uploads.", 403, "ACCESS_DENIED");
    }
    switch (tool) {
      case "start_upload": {
        let apk: Awaited<ReturnType<typeof claimApk>> | undefined;
        const { sessionId, uploadUrl } = await startReleaseUpload(request, grant.userId, async value => {
          if (!ask) return prepareUpload(value, grant);
          apk = await claimApk(request, value, grant);
          claimed = apk;
          return apk.body;
        });
        if (apk) await bindApk(grant, apk, sessionId);
        return json({ sessionId, uploadUrl });
      }
      case "finalize_upload": {
        const { projectId, sessionId } = finalizeInput.parse(await request.json().catch(() => null));
        checkScope(grant, projectId);
        const { releaseId, metadata } = await finalizeReleaseUpload(grant.userId, sessionId, projectId, ask ? grant : undefined);
        const { versionName, versionCode, packageName } = metadata;
        return json({ projectId, releaseId, versionName, versionCode, packageName });
      }
      case "upload_image": {
        const input = mediaUploadParams(request);
        checkScope(grant, input.projectId);
        await checkMediaOwner(request, grant.userId, input.projectId, true);
        const approval = ask ? await claimImage(request, grant, input) : undefined;
        claimed = approval;
        const { id, kind, position, width, height } = await uploadProjectMedia(request, grant.userId, input, approval);
        return json({ projectId: input.projectId, mediaId: id, kind, position, width, height });
      }
      default:
        throw new AppError("Unknown upload tool.", 404, "UNKNOWN_TOOL");
    }
  } catch (error) {
    const actionId = claimed?.id;
    if (actionId) await failUpload(actionId).catch(cleanupError => {
      logger.error("upload.approval_cleanup_failed", { actionId, error: cleanupError });
    });
    if (error instanceof z.ZodError) return apiError(new AppError("Invalid upload request.", 400, "VALIDATION_ERROR"));
    return apiError(error, "Unable to complete upload.");
  }
}
