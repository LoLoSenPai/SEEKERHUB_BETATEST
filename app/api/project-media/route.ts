import { authorizeMediaOwner, mediaApiError, mediaJson } from "@/src/features/project-media/http";
import { getProjectMedia } from "@/src/features/project-media/queries";
import { deleteProjectMedia, reorderProjectMedia } from "@/src/features/project-media/service";
import { mediaUploadParams, uploadProjectMedia } from "@/src/features/project-media/upload";
import { mediaIdSchema, parseMediaInput, readBoundedBody, reorderMediaSchema } from "@/src/features/project-media/validation";
import { AppError } from "@/src/lib/errors";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const projectId = parseMediaInput(mediaIdSchema, new URL(request.url).searchParams.get("projectId"));
    await authorizeMediaOwner(request, projectId, false);
    return mediaJson({ media: await getProjectMedia(projectId) });
  } catch (error) { return mediaApiError(error); }
}

// Raw one-image body, not multipart: reject length before any image/body parsing.
export async function POST(request: Request) {
  try {
    const input = mediaUploadParams(request);
    const userId = await authorizeMediaOwner(request, input.projectId);
    await uploadProjectMedia(request, userId, input);
    return mediaJson({ media: await getProjectMedia(input.projectId) });
  } catch (error) { return mediaApiError(error); }
}

export async function DELETE(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const projectId = parseMediaInput(mediaIdSchema, params.get("projectId"));
    const id = parseMediaInput(mediaIdSchema, params.get("id"));
    const userId = await authorizeMediaOwner(request, projectId);
    await deleteProjectMedia(userId, projectId, id);
    return mediaJson({ media: await getProjectMedia(projectId) });
  } catch (error) { return mediaApiError(error); }
}

export async function PATCH(request: Request) {
  try {
    // Authorize the URL project before reading even the small JSON body.
    const projectId = parseMediaInput(mediaIdSchema, new URL(request.url).searchParams.get("projectId"));
    const userId = await authorizeMediaOwner(request, projectId);
    const body = await readBoundedBody(request, 2048);
    let json: unknown;
    try { json = JSON.parse(body.toString("utf8")); } catch { throw new AppError("Invalid media request.", 400, "INVALID_MEDIA_REQUEST"); }
    const input = parseMediaInput(reorderMediaSchema, json);
    if (input.projectId !== projectId) throw new AppError("Project not found.", 404, "PROJECT_NOT_FOUND");
    await reorderProjectMedia(userId, projectId, input.ids);
    return mediaJson({ media: await getProjectMedia(projectId) });
  } catch (error) { return mediaApiError(error); }
}
