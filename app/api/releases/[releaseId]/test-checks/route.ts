import { z } from "zod";
import { getTesterRelease } from "@/src/features/projects/queries";
import { taskIndexes } from "@/src/features/tester/test-tasks";
import { auth } from "@/src/lib/auth";
import { prisma } from "@/src/lib/db";
import { apiError, AppError } from "@/src/lib/errors";

const checksSchema = z.strictObject({
  progressKey: z.string().min(1),
  tasks: z.array(z.int().positive()).min(1).max(1_000),
  checked: z.boolean(),
});

export async function PATCH(request: Request, { params }: { params: Promise<{ releaseId: string }> }) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
    const userId = session.user.id;
    const releaseId = z.string().cuid().parse((await params).releaseId);
    const { progressKey, tasks, checked } = checksSchema.parse(await request.json().catch(() => null));
    // A tab opened before an account switch must not import the previous tester's checks.
    if (progressKey !== `seekerhub:tasks:${userId}:${releaseId}`) {
      throw new AppError("Refresh to continue with the current account.", 409, "ACCOUNT_CHANGED");
    }

    const result = await getTesterRelease(releaseId, userId);
    if (!result?.decision.canSubmitFeedback) {
      throw new AppError("Tester access required for this release.", 403, "ACCESS_DENIED");
    }
    const valid = new Set(taskIndexes(result.release.changelog));
    if (tasks.some(task => !valid.has(task))) {
      throw new AppError("Invalid task for this release.", 400, "INVALID_TASK");
    }

    if (checked) {
      await prisma.testCheck.createMany({
        data: tasks.map(task => ({ userId, releaseId, task })),
        skipDuplicates: true,
      });
    } else {
      await prisma.testCheck.deleteMany({ where: { userId, releaseId, task: { in: tasks } } });
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    return apiError(error, "Unable to save test progress.");
  }
}
