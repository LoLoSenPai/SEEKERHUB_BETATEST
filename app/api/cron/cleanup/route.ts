import { NextResponse } from "next/server";
import { getServerEnv } from "@/src/lib/env";
import { apiError, AppError } from "@/src/lib/errors";
import { runStorageCleanup } from "@/src/lib/storage/cleanup";
import { maintainNotifications } from "@/src/features/notifications/queue";
import { logger } from "@/src/lib/logger";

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
      maintainNotifications().catch(() => logger.warn("notifications.maintenance_failed")),
    ]);
    return NextResponse.json(cleanup);
  } catch (error) {
    return apiError(error, "Cleanup failed.");
  }
}
