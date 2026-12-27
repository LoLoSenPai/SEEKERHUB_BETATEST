import { z } from "zod";
import { retestCheck } from "@/src/features/feedback/retest-access";
import { getTesterRelease } from "@/src/features/projects/queries";
import { withAccessTransaction } from "@/src/lib/access-transaction";
import { auth } from "@/src/lib/auth";
import { prisma } from "@/src/lib/db";
import { apiError, AppError } from "@/src/lib/errors";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";
import { requireBuilderApiSession } from "@/src/lib/session";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const { user } = await requireBuilderApiSession(request);
    const id = z.string().cuid().parse((await params).id);
    const target = z.string().cuid().parse(new URL(request.url).searchParams.get("target"));
    await consumeRateLimit({ request, action: "feedback.access", limit: 90, windowMs: 60_000, userId: user.id });
    const report = await prisma.feedbackReport.findFirst({
      where: { id, release: { deletedAt: null, project: { ownerId: user.id, deletedAt: null, releases: {
        some: { id: target, status: "PUBLISHED", deletedAt: null },
      } } } },
      select: { userId: true, releaseId: true },
    });
    if (!report) throw new AppError("Report or build not found.", 404, "NOT_FOUND");
    const [original, build] = await Promise.all([
      getTesterRelease(report.releaseId, report.userId), getTesterRelease(target, report.userId),
    ]);
    const result = original?.decision.canViewMetadata ? retestCheck(build?.decision)
      : { kind: "blocked", message: "The original report is no longer available to this tester." };
    return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error, "Unable to check tester access.");
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) throw new AppError("Sign in first.", 401, "AUTH_REQUIRED");
    const userId = session.user.id;
    const id = z.string().cuid().parse((await params).id);
    const { releaseId } = z.strictObject({ releaseId: z.string().cuid() }).parse(await request.json().catch(() => null));
    await consumeRateLimit({ request, action: "retest.accept", ...RATE_LIMITS.feedback, userId, scope: id });
    await withAccessTransaction(async tx => {
      const report = await tx.feedbackReport.findFirst({
        where: { id, userId, status: "READY_TO_RETEST", targetReleaseId: releaseId, retestInviteOffered: true },
        select: { releaseId: true },
      });
      const missing = new AppError("This personal invitation is no longer available.", 404, "NOT_FOUND");
      if (!report) throw missing;
      const original = await getTesterRelease(report.releaseId, userId, tx);
      if (!original?.decision.canViewMetadata) throw missing;
      const target = await getTesterRelease(releaseId, userId, tx);
      if (!target || target.release.projectId !== original.release.projectId) throw missing;
      const { kind } = retestCheck(target.decision);
      if (kind === "blocked") throw missing;
      if (kind !== "invite") return;
      const projectId = target.release.projectId;
      await tx.testerAccess.upsert({ where: { projectId_userId: { projectId, userId } }, create: { projectId, userId }, update: {} });
      await tx.betaEnrollment.create({ data: { userId, releaseId, source: "RETEST" } });
      await tx.auditLog.create({ data: { actorUserId: userId, action: "retest.accepted", targetType: "FeedbackReport", targetId: id } });
    });
    return Response.json({ releaseId });
  } catch (error) {
    return apiError(error, "Unable to accept this retest.");
  }
}
