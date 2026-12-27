import { z } from "zod";
import { requireBuilderApiSession } from "@/src/lib/session";
import { prisma } from "@/src/lib/db";
import { apiError, AppError } from "@/src/lib/errors";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user } = await requireBuilderApiSession(request);
    const id = z.string().cuid().parse((await params).id);
    const { testerRepliedAt } = z.strictObject({ testerRepliedAt: z.iso.datetime() }).parse(await request.json().catch(() => null));
    const where = {
      id, testerRepliedAt: new Date(testerRepliedAt), builderReadAt: null,
      release: { deletedAt: null, project: { ownerId: user.id, deletedAt: null } },
    };
    const report = await prisma.feedbackReport.findFirst({ where, select: { updatedAt: true } });
    if (!report) throw new AppError("This message changed or was already read.", 409, "STALE_REPLY");
    const result = await prisma.feedbackReport.updateMany({
      where: { ...where, updatedAt: report.updatedAt },
      data: { builderReadAt: new Date(), updatedAt: report.updatedAt },
    });
    if (!result.count) throw new AppError("Refresh to see the latest message.", 409, "STALE_REPLY");
    return Response.json({ id });
  } catch (error) {
    return apiError(error, "Unable to mark the message as read.");
  }
}
