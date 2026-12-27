import { GetObjectCommand } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { getBucketName, storageClient } from "@/src/lib/storage/s3";

export const socialHeaders = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

// The caller must authorize the media against its specific source first.
export async function socialImage(media: { storageKey: string; fileSizeBytes: bigint } | null) {
  const headers = socialHeaders;
  if (!media || media.fileSizeBytes > 1024n * 1024n ||
      !/^projects\/[\w-]+\/media\/[\w-]+\.webp$/.test(media.storageKey)) return new Response(null, { status: 404, headers });
   // Return a normalized JPEG, not a redirect to a short-lived private R2 URL.
  const object = await storageClient.send(new GetObjectCommand({
    Bucket: getBucketName(), Key: media.storageKey,
  }), { abortSignal: AbortSignal.timeout(6000) });
  if (!object.Body || object.ContentLength !== Number(media.fileSizeBytes)) {
    if (object.Body && "destroy" in object.Body) object.Body.destroy();
    return new Response(null, { status: 404, headers });
  }
  const image = await sharp(await object.Body.transformToByteArray(), { limitInputPixels: 2_000_000 })
    .flatten({ background: "#fff7eb" }).jpeg({ quality: 85 }).toBuffer();
  return new Response(new Uint8Array(image), { headers: { ...headers, "Content-Type": "image/jpeg" } });
}
