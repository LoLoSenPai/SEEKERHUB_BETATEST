import { auth } from "@/src/lib/auth";
import { readBoundedJson } from "@/src/lib/bounded-json";
import { apiError, AppError } from "@/src/lib/errors";
import { getServerEnv } from "@/src/lib/env";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";
import { normalizeProjectMedia } from "@/src/features/project-media/normalize";
import { readBoundedBody, MAX_MEDIA_INPUT_BYTES } from "@/src/features/project-media/validation";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { getLiveLinks } from "@/src/features/store-feedback/catalog";
import { changeLive, liveAction, refreshLive } from "@/src/features/store-feedback/live";
import { scheduleNotifications } from "@/src/features/notifications/queue";

export const maxDuration = 90;

async function parse(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.split(";")[0] === "application/json") {
    return { input: liveAction.parse(await readBoundedJson(request, 32_000)) };
  }
  if (!contentType.startsWith("multipart/form-data;")) throw new AppError("Unsupported feedback format.", 415);
  const bytes = await readBoundedBody(request, MAX_MEDIA_INPUT_BYTES + 64 * 1024);
  const form = await new Response(new Uint8Array(bytes), { headers: { "content-type": contentType } })
    .formData().catch(() => null);
  const file = form?.get("screenshot");
  const payload = form?.get("payload");
  if (!(file instanceof File) || typeof payload !== "string" || payload.length > 32_000 ||
      file.size > MAX_MEDIA_INPUT_BYTES || !file.size || [...form!.keys()].length !== 2) {
    throw new AppError("Attach one screenshot up to 3 MiB.");
  }
  const input = liveAction.parse(await new Response(payload).json().catch(() => null));
  if (input.action !== "create") throw new AppError("Only a new report can include a screenshot.");
  return { input, file };
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!isStoreImportEnabled()) throw new AppError("Feedback is unavailable.", 404);
    if (request.headers.has("authorization") || request.headers.get("sec-fetch-site") === "cross-site" ||
        request.headers.get("origin") !== new URL(getServerEnv().BETTER_AUTH_URL).origin) {
      throw new AppError("Use the SeekerHub feedback page.", 403);
    }
    const session = await auth.api.getSession({ headers: request.headers });
    const { id } = await params;
    if (request.headers.get("x-live-action") === "refresh") {
      await consumeRateLimit({ request, action: "live.refresh", limit: 30, windowMs: 600_000 });
      await refreshLive(id, session?.session.id ?? null);
      return Response.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (!session) throw new AppError("Sign in to send feedback.", 401);
    if (id === "inbox") {
      const role = request.headers.get("x-live-action");
      if (role !== "publisher" && role !== "tester") throw new AppError("Unknown inbox.");
      await consumeRateLimit({ request, userId: session.user.id, action: "live.inbox", limit: 10, windowMs: 600_000 });
      const sessionId = session.session.id;
      const pending = await getLiveLinks({ sessionId, publisher: role === "publisher", pendingRefresh: true });
      const checks = await Promise.allSettled(pending.map(link => refreshLive(link.liveId, sessionId)));
      return Response.json({ refreshed: checks.some(result => result.status === "fulfilled") },
        { headers: { "Cache-Control": "private, no-store" } });
    }
    const { input, file } = await parse(request);
    const bucket = input.action === "create" ? { action: "live.create", ...RATE_LIMITS.feedback }
      : input.action === "read" ? { action: "live.read", limit: 600, windowMs: 3600_000 }
      : input.action === "notifications" ? { action: "live.notifications", limit: 60, windowMs: 3600_000 }
      : { action: "live.message", limit: 90, windowMs: 3600_000 };
    await consumeRateLimit({
      request, userId: session.user.id, ...bucket,
    });
    if (file) await consumeRateLimit({ request, action: "feedback.attachment", limit: 20, windowMs: 3600_000 });
    const image = file && await normalizeProjectMedia(Buffer.from(await file.arrayBuffer()), "FEEDBACK");
    if (await changeLive(id, session.session.id, input, image?.data)) scheduleNotifications();
    return Response.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error, "Unable to update this conversation.");
  }
}
