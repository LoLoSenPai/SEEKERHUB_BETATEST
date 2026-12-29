import { z } from "zod";
import { feedbackUpdateSchema, updateFeedback } from "@/src/features/feedback/update-feedback";
import { apiError } from "@/src/lib/errors";
import { requireBuilderApiSession } from "@/src/lib/session";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user } = await requireBuilderApiSession(request);
    const id = z.string().cuid().parse((await params).id);
    const body = feedbackUpdateSchema.parse(await request.json().catch(() => null));
    await updateFeedback(request, user.id, id, body);
    return Response.json({ id });
  } catch (error) {
    return apiError(error, "Unable to update feedback.");
  }
}
