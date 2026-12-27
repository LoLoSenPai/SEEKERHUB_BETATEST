import { z } from "zod";
import { reviewBeta, reviewInput } from "@/src/features/betas/moderation";
import { scheduleNotifications } from "@/src/features/notifications/queue";
import { requireBuilderApiSession } from "@/src/lib/session";
import { AppError, apiError } from "@/src/lib/errors";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user, builderProfile } = await requireBuilderApiSession(request);
    if (!builderProfile.isAdmin) throw new AppError("Administrator access is required.", 403, "ADMIN_REQUIRED");
    const id = z.uuid().parse((await params).id);
    const input = reviewInput.parse(await request.json().catch(() => null));
    const result = await reviewBeta(id, user.id, input);
    if (["approve", "requestChanges", "reject", "suspend", "restore"].includes(input.action)) scheduleNotifications();
    return Response.json(result);
  } catch (error) {
    return apiError(error, "Unable to update this submission.");
  }
}
