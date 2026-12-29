import { z } from "zod";
import { browserOwner, activeConnection } from "@/src/features/ai/connections";
import { readBoundedJson } from "@/src/lib/bounded-json";
import { prisma } from "@/src/lib/db";
import { apiError, AppError } from "@/src/lib/errors";

export async function POST(request: Request) {
  try {
    const userId = await browserOwner(request);
    const { id } = z.strictObject({ id: z.string().cuid() }).parse(await readBoundedJson(request, 256));
    const connection = await prisma.aiConnection.findFirst({
      where: { id, userId, ...activeConnection() }, select: { lastUsedAt: true },
    });
    if (!connection) throw new AppError("This connection is no longer active.", 404, "INACTIVE");
    return Response.json({ connected: !!connection.lastUsedAt }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
