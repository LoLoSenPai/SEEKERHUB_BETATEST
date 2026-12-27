import { z } from "zod";
import { joinBeta } from "@/src/features/betas/enrollment";
import { auth } from "@/src/lib/auth";
import { apiError, AppError } from "@/src/lib/errors";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (request.headers.get("sec-fetch-site") === "cross-site" || !request.headers.get("content-type")?.startsWith("application/json")) {
      throw new AppError("Join from the beta page.", 403, "ORIGIN_REQUIRED");
    }
    const user = (await auth.api.getSession({ headers: request.headers }))?.user;
    if (!user) throw new AppError("Start a tester session to join.", 401, "AUTH_REQUIRED");
    const id = z.uuid().parse((await params).id);
    z.strictObject({}).parse(await request.json().catch(() => null));
    await consumeRateLimit({ request, action: "beta.join", userId: user.id, ...RATE_LIMITS.claim });
    return Response.json(await joinBeta(id, user.id));
  } catch (error) {
    return apiError(error, "Unable to join this beta.");
  }
}
