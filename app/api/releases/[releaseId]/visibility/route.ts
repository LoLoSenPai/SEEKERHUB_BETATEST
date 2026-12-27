import { revalidatePath } from "next/cache";
import { z } from "zod";
import { changeVisibility, visibilityInput } from "@/src/features/betas/visibility";
import { apiError, AppError } from "@/src/lib/errors";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";
import { requireBuilderApiSession } from "@/src/lib/session";
import { scheduleNotifications } from "@/src/features/notifications/queue";
import { verifyStoredApk } from "@/src/features/betas/stored-apk";
import { prisma } from "@/src/lib/db";
import { getServerEnv } from "@/src/lib/env";

export const runtime = "nodejs";
export const maxDuration = 300;

// Operator smoke test of this exact function bundle. No session creation, DB
// writes, download URLs or listing changes. Only an admin's known APK can run.
export async function HEAD(request: Request, { params }: { params: Promise<{ releaseId: string }> }) {
  const { CRON_SECRET, ADMIN_EMAILS } = getServerEnv();
  const headers = { "Cache-Control": "private, no-store" };
  const unavailable = () => new Response(null, { status: 404, headers });
  if (!CRON_SECRET || request.headers.get("authorization") !== "Bearer " + CRON_SECRET) return unavailable();
  const checksum = request.headers.get("x-apk-sha256");
  const { releaseId } = await params;
  if (!checksum || !/^[0-9a-f]{64}$/.test(checksum) || !z.cuid().safeParse(releaseId).success) return unavailable();
  try {
    const release = await prisma.release.findFirst({
      where: {
        id: releaseId, status: "PUBLISHED", deletedAt: null, betaListing: null,
        buildAsset: { validatedAt: { not: null }, sha256Checksum: checksum },
        project: {
          deletedAt: null, betaSuspendedAt: null, owner: {
            emailVerified: true, isAnonymous: false, email: { in: ADMIN_EMAILS, mode: "insensitive" },
            builderProfile: { isAdmin: true, status: "ACTIVE" },
          },
        },
      },
      select: {
        versionCode: true, versionName: true, project: { select: { androidPackageName: true } },
        buildAsset: { select: { bucket: true, storageKey: true, sha256Checksum: true, fileSizeBytes: true, signerSha256: true } },
      },
    });
    if (!release?.buildAsset || !release.project.androidPackageName) return unavailable();
    const { signerSha256, androidDebugCertificate } = await verifyStoredApk({
      asset: release.buildAsset, packageName: release.project.androidPackageName,
      versionName: release.versionName, versionCode: release.versionCode,
    });
    if (release.buildAsset.signerSha256 && release.buildAsset.signerSha256 !== signerSha256) {
      return new Response(null, { status: 409, headers });
    }
    return new Response(null, { status: 204, headers: {
      ...headers, "X-APK-Check": androidDebugCertificate ? "verified-android-debug" : "verified",
    } });
  } catch (error) {
    return new Response(null, { status: error instanceof AppError ? error.status : 503, headers });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ releaseId: string }> }) {
  try {
    const { user } = await requireBuilderApiSession(request);
    const releaseId = z.cuid().parse((await params).releaseId);
    const input = visibilityInput.parse(await request.json().catch(() => null));
    // Withdrawing a listing must remain possible even at the opening limit.
    if (input.mode !== "PRIVATE") {
      await consumeRateLimit({ request, action: "release.visibility", ...RATE_LIMITS.upload, userId: user.id });
    }
    const { mode, slug, previousListingId } = await changeVisibility(user.id, releaseId, input);
    if (mode === "PUBLIC") scheduleNotifications();
    const project = `/builder/apps/${slug}`;
    for (const path of ["/builder", project, `${project}/releases/${releaseId}`, `${project}/invites`,
      "/explore", "/tester", `/tester/releases/${releaseId}`, "/admin/betas"]) revalidatePath(path);
    if (previousListingId) revalidatePath(`/beta/${previousListingId}`);
    return Response.json({ mode });
  } catch (error) {
    return apiError(error, "Unable to change visibility. Refresh the release and try again.");
  }
}
