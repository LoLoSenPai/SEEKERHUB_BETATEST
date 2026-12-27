import { revalidatePath } from "next/cache";
import { z } from "zod";
import { verifyDraftApk } from "@/src/features/releases/verify-draft";
import { apiError } from "@/src/lib/errors";
import { consumeRateLimit, RATE_LIMITS } from "@/src/lib/rate-limit";
import { requireBuilderApiSession } from "@/src/lib/session";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request, { params }: { params: Promise<{ releaseId: string }> }) {
  try {
    const { user } = await requireBuilderApiSession(request);
    const releaseId = z.cuid().parse((await params).releaseId);
    await consumeRateLimit({ request, action: "release.verify", ...RATE_LIMITS.upload, userId: user.id });
    const { slug, androidDebugCertificate } = await verifyDraftApk(user.id, releaseId);
    const path = `/builder/apps/${slug}`;
    revalidatePath(path);
    revalidatePath(`${path}/releases/${releaseId}`);
    return Response.json({ androidDebugCertificate });
  } catch (error) {
    return apiError(error, "Unable to verify the APK. Your draft is saved. Try again later.");
  }
}
