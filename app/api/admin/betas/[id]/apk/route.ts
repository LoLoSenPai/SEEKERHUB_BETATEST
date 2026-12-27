import { z } from "zod";
import { assertModerator } from "@/src/features/betas/moderation";
import { requireOpenBetas } from "@/src/features/betas/publication";
import { requireBuilderApiSession } from "@/src/lib/session";
import { apiError, AppError } from "@/src/lib/errors";
import { prisma } from "@/src/lib/db";
import { createSignedDownloadUrl } from "@/src/lib/storage/s3";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user } = await requireBuilderApiSession(request);
    requireOpenBetas();
    const id = z.uuid().parse((await params).id);
    const key = await prisma.$transaction(async tx => {
      await assertModerator(tx, user.id);
      const build = await tx.buildAsset.findFirst({
        where: { validatedAt: { not: null }, release: {
          betaListing: { id, OR: [
            { withdrawnAt: null }, { reports: { some: { resolvedAt: null } } }, { review: "SUSPENDED" },
          ] }, deletedAt: null, project: { deletedAt: null },
        } },
        select: { storageKey: true },
      });
      if (!build) throw new AppError("The submitted APK is unavailable.", 404, "NOT_FOUND");
      await tx.auditLog.create({ data: {
        actorUserId: user.id, action: "beta.inspect_apk", targetType: "BetaListing", targetId: id,
      } });
      return build.storageKey;
    });
    const url = await createSignedDownloadUrl(key, "review-" + id + ".apk");
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
  } catch (error) {
    return apiError(error, "Unable to inspect this APK.");
  }
}
