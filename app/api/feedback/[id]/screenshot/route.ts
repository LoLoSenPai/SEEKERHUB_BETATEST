import { getSession } from "@/src/lib/session";
import { prisma } from "@/src/lib/db";
import { getTesterRelease } from "@/src/features/projects/queries";
import { apiError, AppError } from "@/src/lib/errors";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession();
    const { id } = await params;
    const missing = new AppError("Attachment unavailable.", 404, "NOT_FOUND");
    if (!session) throw missing;
    const report = await prisma.feedbackReport.findFirst({
      where: { id, release: { deletedAt: null, project: { deletedAt: null } } },
      select: { userId: true, releaseId: true, release: { select: { project: { select: { ownerId: true } } } } },
    });
    if (!report) throw missing;
    const { user } = session;
    if (user.id === report.release.project.ownerId && user.emailVerified && !user.isAnonymous) {
      const builder = await prisma.builderProfile.findUnique({ where: { userId: user.id }, select: { status: true } });
      if (builder?.status !== "ACTIVE") throw missing;
    } else if (user.id !== report.userId || !(await getTesterRelease(report.releaseId, user.id))?.decision.canViewMetadata) {
      throw missing;
    }
    const image = await prisma.feedbackScreenshot.findFirst({
      where: { reportId: id, createdAt: { gt: new Date(Date.now() - 30 * 86400_000) } }, select: { webp: true },
    });
    if (!image) throw missing;
    return new Response(new Uint8Array(image.webp), { headers: {
      "Content-Type": "image/webp", "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin",
    } });
  } catch (error) {
    return apiError(error, "Unable to load attachment.");
  }
}
