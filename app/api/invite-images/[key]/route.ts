import { GetObjectCommand } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { verifyInviteImageKey } from "@/src/features/invites/preview-image";
import { getInviteArtwork } from "@/src/features/projects/queries";
import { getBucketName, storageClient } from "@/src/lib/storage/s3";
import { logger } from "@/src/lib/logger";

const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

export async function GET(_request: Request, { params }: { params: Promise<{ key: string }> }) {
  const proof = verifyInviteImageKey((await params).key);
  const missing = () => new Response(null, { status: 404, headers });
  if (!proof) return missing();
  try {
    const media = await getInviteArtwork(proof.inviteId, proof.mediaId);
    if (!media || media.fileSizeBytes > 1024n * 1024n ||
        !/^projects\/[\w-]+\/media\/[\w-]+\.webp$/.test(media.storageKey)) return missing();

    // Return a normalized JPEG, not a redirect to a short-lived private R2 URL.
    const object = await storageClient.send(new GetObjectCommand({
      Bucket: getBucketName(), Key: media.storageKey,
    }), { abortSignal: AbortSignal.timeout(6000) });
    if (!object.Body || object.ContentLength !== Number(media.fileSizeBytes)) {
      if (object.Body && "destroy" in object.Body) object.Body.destroy();
      return missing();
    }
    const image = await sharp(await object.Body.transformToByteArray(), { limitInputPixels: 2_000_000 })
      .flatten({ background: "#fff7eb" }).jpeg({ quality: 85 }).toBuffer();
    return new Response(new Uint8Array(image), { headers: { ...headers, "Content-Type": "image/jpeg" } });
  } catch {
    logger.error("invite.artwork_failed", { mediaId: proof.mediaId });
    return new Response(null, { status: 503, headers });
  }
}
