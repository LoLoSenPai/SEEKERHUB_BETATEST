import { z } from "zod";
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
    return Response.json(await manageBeta(id, user.id, input));
  } catch (error) {
    return apiError(error, "Unable to update this beta.");
  }
}
