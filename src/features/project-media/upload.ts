import { AppError } from "@/src/lib/errors";
import { normalizeProjectMedia } from "./normalize";
import { storeProjectMedia } from "./service";
import { MAX_MEDIA_INPUT_BYTES, parseMediaInput, readBoundedBody, uploadMediaSchema } from "./validation";

export function mediaUploadParams(request: Request) {
  const params = new URL(request.url).searchParams;
  return parseMediaInput(uploadMediaSchema, {
    projectId: params.get("projectId"), kind: params.get("kind"),
    ...(params.has("replaceId") ? { replaceId: params.get("replaceId") } : {}),
  });
}

// Only read the binary body after the caller has checked ownership.
export async function uploadProjectMedia(request: Request, userId: string, input: ReturnType<typeof mediaUploadParams>) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(request.headers.get("content-type") ?? "")) {
    throw new AppError("Use a JPEG, PNG or WebP image.", 415, "INVALID_MEDIA_TYPE");
  }
  const body = await readBoundedBody(request, MAX_MEDIA_INPUT_BYTES);
  const normalized = await normalizeProjectMedia(body, input.kind);
  return storeProjectMedia({ userId, ...input, ...normalized });
}
