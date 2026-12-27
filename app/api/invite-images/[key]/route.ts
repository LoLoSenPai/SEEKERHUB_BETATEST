import { verifyInviteImageKey } from "@/src/features/invites/preview-image";
import { getInviteArtwork } from "@/src/features/projects/queries";
import { socialHeaders as headers, socialImage } from "@/src/features/project-media/social-image";
import { logger } from "@/src/lib/logger";

export async function GET(_request: Request, { params }: { params: Promise<{ key: string }> }) {
  const proof = verifyInviteImageKey((await params).key);
  if (!proof) return new Response(null, { status: 404, headers });
  try {
    return await socialImage(await getInviteArtwork(proof.inviteId, proof.mediaId));
  } catch {
    logger.error("invite.artwork_failed", { mediaId: proof.mediaId });
    return new Response(null, { status: 503, headers });
  }
}
