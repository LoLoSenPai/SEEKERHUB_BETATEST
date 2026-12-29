import { z } from "zod";
import { browserOwner, issueConnection, revokeConnection } from "@/src/features/ai/connections";
import { readBoundedJson } from "@/src/lib/bounded-json";
import { consumeRateLimit } from "@/src/lib/rate-limit";
import { apiError } from "@/src/lib/errors";

export async function POST(request: Request) {
  try {
    const userId = await browserOwner(request);
    await consumeRateLimit({ request, action: "ai.issue", limit: 10, windowMs: 3600_000, userId });
    const data = await issueConnection(userId, await readBoundedJson(request, 2048));
    return Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const userId = await browserOwner(request);
    const { id } = z.strictObject({ id: z.string().cuid() }).parse(await readBoundedJson(request, 256));
    await revokeConnection(userId, id);
    return Response.json({ revoked: true });
  } catch (error) {
    return apiError(error);
  }
}
