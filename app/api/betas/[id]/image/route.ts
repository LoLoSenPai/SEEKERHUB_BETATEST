import { z } from "zod";
import { activeBetaRelease, openBetasEnabled } from "@/src/features/betas/policy";
import { socialHeaders as headers, socialImage } from "@/src/features/project-media/social-image";
import { prisma } from "@/src/lib/db";
import { logger } from "@/src/lib/logger";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const missing = () => new Response(null, { status: 404, headers });
  if (!openBetasEnabled() || !z.uuid().safeParse(id).success) return missing();
  try {
    const listing = await prisma.betaListing.findFirst({
      where: { id, mode: "PUBLIC", review: "APPROVED", release: activeBetaRelease },
      select: { mediaIds: true, release: { select: { projectId: true } } },
    });
    if (!listing) return missing();
    const media = await prisma.projectMedia.findMany({
      where: { projectId: listing.release.projectId, id: { in: listing.mediaIds },
        status: { in: ["READY", "RETAINED"] },
        deletedAt: null, kind: { in: ["ICON", "BANNER"] } },
      select: { kind: true, storageKey: true, fileSizeBytes: true },
    });
    return await socialImage(media.find(item => item.kind === "BANNER") ?? media[0] ?? null);
  } catch {
    logger.error("beta.artwork_failed", {});
    return new Response(null, { status: 503, headers });
  }
}
