import { z } from "zod";
import { queueNotification, scheduleNotifications } from "@/src/features/notifications/queue";
import { activeBetaRelease } from "@/src/features/betas/policy";
import { requireOpenBetas } from "@/src/features/betas/publication";
import { betaReportInput } from "@/src/features/betas/report";
import { auth } from "@/src/lib/auth";
import { prisma } from "@/src/lib/db";
import { apiError, AppError } from "@/src/lib/errors";
import { consumeRateLimit } from "@/src/lib/rate-limit";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireOpenBetas();
    const listingId = z.uuid().parse((await params).id);
    if (!request.headers.get("content-type")?.startsWith("application/json") || request.headers.get("sec-fetch-site") === "cross-site") {
      throw new AppError("Use the form on the beta page.", 403, "ORIGIN_REQUIRED");
    }
    // A report must not require joining or installing the suspected build.
    await consumeRateLimit({ request, action: "beta.report.ip", limit: 5, windowMs: 3_600_000 });
    const data = betaReportInput.parse(await request.json().catch(() => null));
    const userId = (await auth.api.getSession({ headers: request.headers }))?.user.id;
    if (userId) await consumeRateLimit({ request, action: "beta.report.account", userId, limit: 5, windowMs: 3_600_000 });
    const listing = await prisma.betaListing.findFirst({
      where: { id: listingId, review: "APPROVED", release: activeBetaRelease }, select: { id: true },
    });
    if (!listing) throw new AppError("Beta not found.", 404, "NOT_FOUND");
    const inserted = await prisma.$transaction(async tx => {
      const { count } = await tx.betaReport.createMany({ data: [{ ...data, listingId, userId }], skipDuplicates: true });
      if (count) await queueNotification(tx, { kind: "BETA_REPORT", subjectId: listingId });
      return count;
    });
    if (inserted) scheduleNotifications();
    return Response.json({ received: true });
  } catch (error) {
    return apiError(error, "Unable to submit your report.");
  }
}
