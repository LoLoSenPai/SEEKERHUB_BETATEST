import { z } from "zod";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { acceptStoreInvite, isStoreInviteToken } from "@/src/features/store-feedback/invitations";
import { auth } from "@/src/lib/auth";
import { readBoundedJson } from "@/src/lib/bounded-json";
import { getServerEnv } from "@/src/lib/env";
import { AppError } from "@/src/lib/errors";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";

export const maxDuration = 90;

const accept = z.strictObject({ action: z.literal("accept") });
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    if (!isStoreImportEnabled()) throw new AppError("Invitations are unavailable.", 404);
    if (request.headers.has("authorization") || request.headers.get("sec-fetch-site") === "cross-site" ||
        request.headers.get("origin") !== new URL(getServerEnv().BETTER_AUTH_URL).origin) {
      throw new AppError("Use the SeekerHub invitation page.", 403);
    }
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session || session.user.isAnonymous) throw new AppError("Sign in to accept this invitation.", 401);
    await consumeRateLimit({ request, userId: session.user.id, action: "live.invite.accept", ...RATE_LIMITS.claim });
    const { token } = await params;
    if (!isStoreInviteToken(token)) throw new AppError("This invitation is unavailable.", 404);
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new AppError("Expected JSON.", 415);
    }
    if (!accept.safeParse(await readBoundedJson(request, 256)).success) {
      throw new AppError("Confirm the invitation before continuing.", 400);
    }
    const { liveId } = await acceptStoreInvite(session.session.id, token);
    return Response.json({ liveId }, { headers });
  } catch (error) {
    // Never pass a request or unexpected error containing the invitation URL to a logger.
    const status = error instanceof AppError ? error.status : 500;
    const message = error instanceof AppError && status < 500 ? error.message : "Could not accept this invitation.";
    return Response.json({ error: message }, { status, headers });
  }
}
