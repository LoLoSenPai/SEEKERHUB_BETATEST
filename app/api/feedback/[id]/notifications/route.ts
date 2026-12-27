import { z } from "zod";
import { auth } from "@/src/lib/auth";
import { prisma } from "@/src/lib/db";
import { apiError, AppError } from "@/src/lib/errors";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
    const id = z.string().cuid().parse((await params).id);
    z.strictObject({ notifyByEmail: z.literal(false) }).parse(await request.json().catch(() => null));
    // Allow opting out even after losing release access. Do not invalidate an open editor.
    const where = { id, userId: session.user.id };
    const report = await prisma.feedbackReport.findFirst({ where, select: { updatedAt: true } });
    if (!report) throw new AppError("Feedback not found.", 404, "NOT_FOUND");
    const result = await prisma.feedbackReport.updateMany({
      where: { ...where, updatedAt: report.updatedAt },
      data: { notifyByEmail: false, updatedAt: report.updatedAt },
    });
    if (!result.count) throw new AppError("This report changed. Please try again.", 409, "STALE_REPORT");
    return Response.json({ id });
  } catch (error) {
    return apiError(error, "Unable to turn off emails.");
  }
}
