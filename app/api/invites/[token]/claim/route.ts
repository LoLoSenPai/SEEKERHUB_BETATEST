import { NextResponse } from "next/server";
import { auth } from "@/src/lib/auth";
import { claimInvite } from "@/src/lib/invite-access";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";
import { apiError, AppError } from "@/src/lib/errors";

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  try {
    const session = await auth.api.getSession({ headers: request.headers });

    if (!session) {
      throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
    }

    await consumeRateLimit({
      request,
      action: "invite.claim",
      ...RATE_LIMITS.claim,
    });

    const result = await claimInvite(token, session.user.id);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return apiError(error, "Unable to claim invite.");
  }
}
