import { NextResponse } from "next/server";
import { auth } from "@/src/lib/auth";
import { prisma } from "@/src/lib/db";
import { getTesterRelease } from "@/src/features/projects/queries";
import { parseFeedback } from "@/src/features/feedback/screenshot";
import { normalizeProjectMedia } from "@/src/features/project-media/normalize";
import { detectDeviceContextFromUserAgent } from "@/src/lib/device/detect";
import { needsAccountEmail } from "@/src/lib/workspace";
import { reportDetails } from "@/src/features/feedback/feedback";
import { apiError, AppError } from "@/src/lib/errors";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";

export async function POST(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });

    if (!session) {
      throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
    }

    const { body, file } = await parseFeedback(request);
    await consumeRateLimit({
      request,
      action: "feedback.submit",
      ...RATE_LIMITS.feedback,
      userId: session.user.id,
      scope: body.releaseId,
    });
    const testerRelease = await getTesterRelease(body.releaseId, session.user.id);

    if (!testerRelease?.decision.canSubmitFeedback) {
      return NextResponse.json({ error: "You do not have access to submit feedback for this release." }, { status: 403 });
    }

    if (body.deviceProfileId) {
      const deviceProfile = await prisma.deviceProfile.findFirst({
        where: {
          id: body.deviceProfileId,
          userId: session.user.id,
        },
      });

      if (!deviceProfile) {
        return NextResponse.json({ error: "Device profile not found." }, { status: 404 });
      }
    }

    const device = detectDeviceContextFromUserAgent({ userAgent: request.headers.get("user-agent") ?? "" });
    const data = {
        releaseId: body.releaseId,
        userId: session.user.id,
        deviceProfileId: body.shareDevice === false ? null : body.deviceProfileId,
        ...reportDetails(body),
        description: body.description,
        sentiment: body.sentiment,
        notifyByEmail: Boolean(body.notifyByEmail && session.user.emailVerified && !session.user.isAnonymous
          && !needsAccountEmail(session.user.email)),
        deviceContextJson: body.shareDevice
          ? { platform: device.osName ?? "Unknown", browser: device.browserName ?? "Unknown" }
          : undefined,
    };
    const select = { id: true } as const;
    if (!file) return NextResponse.json(await prisma.feedbackReport.create({ data, select }));

    await consumeRateLimit({ request, action: "feedback.attachment", limit: 20, windowMs: 3600_000 });
    const image = await normalizeProjectMedia(Buffer.from(await file.arrayBuffer()), "FEEDBACK");
    const projectId = testerRelease.release.projectId;
    // At most 50 compressed, expiring images (under 8 MiB) per app. Keep the
    // bytes in a separate row so no list query or email ever loads them.
    const feedback = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "AppProject" WHERE id = ${projectId} FOR UPDATE`;
      const count = await tx.feedbackScreenshot.count({ where: { report: { release: { projectId } } } });
      if (count >= 50) throw new AppError("This app has reached its screenshot limit. Remove the image to send feedback.", 409, "ATTACHMENT_LIMIT");
      return tx.feedbackReport.create({
        data: { ...data, screenshot: { create: { webp: new Uint8Array(image.data) } } },
        select,
      });
    });
    return NextResponse.json(feedback);
  } catch (error) {
    return apiError(error, "Unable to submit feedback.");
  }
}
