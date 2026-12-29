import { NextResponse } from "next/server";
import { getServerEnv } from "@/src/lib/env";
import { apiError, AppError } from "@/src/lib/errors";
import { runStorageCleanup } from "@/src/lib/storage/cleanup";
import { maintainNotifications } from "@/src/features/notifications/queue";
import { logger } from "@/src/lib/logger";
import { prisma } from "@/src/lib/db";

export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const secret = getServerEnv().CRON_SECRET;
    if (!secret)
      throw new AppError(
        "Cleanup cron is not configured.",
        503,
        "CRON_NOT_CONFIGURED",
      );
    if (request.headers.get("authorization") !== "Bearer " + secret) {
      throw new AppError("Unauthorized.", 401, "UNAUTHORIZED");
    }
    const [cleanup] = await Promise.all([
      runStorageCleanup(),
      prisma.aiAction.updateMany({
        where: { status: { in: ["PENDING", "APPROVED", "QUEUED"] }, expiresAt: { lte: new Date() } },
        data: { status: "EXPIRED", payload: {} },
      }).catch(() => logger.warn("ai.expiry_failed")),
      // A stopped worker may have committed the change before recording the result.
      prisma.aiAction.updateMany({
        where: { status: "PROCESSING", expiresAt: { lte: new Date(Date.now() - 300_000) } },
        data: { status: "UNKNOWN", payload: {} },
      }).catch(() => logger.warn("ai.processing_cleanup_failed")),
      prisma.aiAction.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 30 * 86_400_000) } } })
        .catch(() => logger.warn("ai.cleanup_failed")),
      maintainNotifications().catch(() => logger.warn("notifications.maintenance_failed")),
    ]);
    return NextResponse.json(cleanup);
  } catch (error) {
    return apiError(error, "Cleanup failed.");
  }
}
