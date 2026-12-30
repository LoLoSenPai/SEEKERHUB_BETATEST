import { auth } from "@/src/lib/auth";
import { apiError, AppError } from "@/src/lib/errors";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { readLiveScreenshot } from "@/src/features/store-feedback/live";

export const maxDuration = 75;

export async function GET(request: Request, { params }: { params: Promise<{ id: string; threadId: string }> }) {
  try {
    if (!isStoreImportEnabled() || request.headers.has("authorization") ||
        request.headers.get("sec-fetch-site") === "cross-site") throw new AppError("Not found.", 404);
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) throw new AppError("Not found.", 404);
    const { id, threadId } = await params;
    const image = await readLiveScreenshot(id, session.session.id, threadId);
    return new Response(new Uint8Array(image), { headers: {
      "Content-Type": "image/webp", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin", "Content-Security-Policy": "default-src 'none'; sandbox",
    } });
  } catch (error) {
    return apiError(error, "Unable to load this screenshot.");
  }
}
