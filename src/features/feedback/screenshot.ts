import { z } from "zod";
import { AppError } from "@/src/lib/errors";
import { feedbackInputSchema } from "@/src/lib/validation";
import { MAX_MEDIA_INPUT_BYTES, readBoundedBody } from "@/src/features/project-media/validation";

const schema = feedbackInputSchema.extend({
  notifyByEmail: z.boolean().optional(),
  shareDevice: z.boolean().optional(),
});

export async function parseFeedback(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.startsWith("multipart/form-data;")) {
    return { body: schema.parse(await request.json().catch(() => null)), file: null };
  }
  const bytes = await readBoundedBody(request, MAX_MEDIA_INPUT_BYTES + 64 * 1024);
  const form = await new Response(new Uint8Array(bytes), { headers: { "content-type": contentType } })
    .formData().catch(() => null);
  const file = form?.get("screenshot");
  const payload = form?.get("payload");
  if (!file || typeof file === "string" || typeof payload !== "string" || payload.length > 32_000) {
    throw new AppError("Could not read the attached screenshot.", 400, "INVALID_ATTACHMENT");
  }
  return { body: schema.parse(await new Response(payload).json().catch(() => null)), file };
}
