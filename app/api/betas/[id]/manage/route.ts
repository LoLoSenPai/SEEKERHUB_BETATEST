import { z } from "zod";
import { scheduleNotifications } from "@/src/features/notifications/queue";
import { manageBeta, manageInput } from "@/src/features/betas/publication";
import { apiError } from "@/src/lib/errors";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";
import { requireBuilderApiSession } from "@/src/lib/session";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user } = await requireBuilderApiSession(request);
    const id = z.uuid().parse((await params).id);
    const input = manageInput.parse(await request.json().catch(() => null));
    await consumeRateLimit({ request, action: "beta.manage", userId: user.id, ...RATE_LIMITS.claim });
    const result = await manageBeta(id, user.id, input);
    if (input.action === "resubmit") scheduleNotifications();
    return Response.json(result);
  } catch (error) {
    return apiError(error, "Unable to update this beta.");
  }
}
