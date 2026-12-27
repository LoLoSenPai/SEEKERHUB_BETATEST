import { z } from "zod";
import { getTesterRelease } from "@/src/features/projects/queries";
import { auth } from "@/src/lib/auth";
import { prisma } from "@/src/lib/db";
import { apiError, AppError } from "@/src/lib/errors";

const readSchema = z.strictObject({ repliedAt: z.iso.datetime() });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
    const id = z.string().cuid().parse((await params).id);
    const { repliedAt } = readSchema.parse(await request.json().catch(() => null));
    const where = { id, userId: session.user.id };
    const report = await prisma.feedbackReport.findFirst({
      where,
      select: { releaseId: true, updatedAt: true },
    });
    if (!report || !(await getTesterRelease(report.releaseId, session.user.id))?.decision.canViewMetadata) {
      throw new AppError("Feedback not found.", 404, "NOT_FOUND");
    }

    // A read receipt should not invalidate the builder's open editor.
    const eventTime = new Date(repliedAt);
    const result = await prisma.feedbackReport.updateMany({
      where: { ...where, repliedAt: eventTime, updatedAt: report.updatedAt,
        OR: [{ replyReadAt: null }, { replyReadAt: { lt: eventTime } }] },
      data: { replyReadAt: new Date(Math.max(Date.now(), eventTime.getTime())), updatedAt: report.updatedAt },
    });
    if (!result.count) throw new AppError("This reply changed. Refresh to see the latest update.", 409, "STALE_REPLY");
    return Response.json({ id });
  } catch (error) {
    return apiError(error, "Unable to mark the reply as read.");
  }
}
