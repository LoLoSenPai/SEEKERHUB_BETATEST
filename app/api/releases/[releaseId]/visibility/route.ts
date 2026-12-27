import { revalidatePath } from "next/cache";
import { z } from "zod";
import { changeVisibility, visibilityInput } from "@/src/features/betas/visibility";
import { apiError } from "@/src/lib/errors";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";
import { requireBuilderApiSession } from "@/src/lib/session";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request, { params }: { params: Promise<{ releaseId: string }> }) {
  try {
    const { user } = await requireBuilderApiSession(request);
    const releaseId = z.cuid().parse((await params).releaseId);
    const input = visibilityInput.parse(await request.json().catch(() => null));
    // Withdrawing a listing must remain possible even at the opening limit.
    if (input.mode !== "PRIVATE") {
      await consumeRateLimit({ request, action: "release.visibility", ...RATE_LIMITS.upload, userId: user.id });
    }
    const { mode, slug, previousListingId } = await changeVisibility(user.id, releaseId, input);
    const project = `/builder/apps/${slug}`;
    for (const path of ["/builder", project, `${project}/releases/${releaseId}`, `${project}/invites`,
      "/explore", "/tester", `/tester/releases/${releaseId}`, "/admin/betas"]) revalidatePath(path);
    if (previousListingId) revalidatePath(`/beta/${previousListingId}`);
    return Response.json({ mode });
  } catch (error) {
    return apiError(error, "Unable to change visibility. Refresh the release and try again.");
  }
}
