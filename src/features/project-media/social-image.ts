import { GetObjectCommand } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { getBucketName, storageClient } from "@/src/lib/storage/s3";

export const socialHeaders = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

type ImageSource = { storageKey: string; fileSizeBytes: bigint };

// The caller must authorize the media against its specific source first.
export async function readProjectJpeg(media: ImageSource | null, usage: "social" | "email") {
  if (!media || media.fileSizeBytes > 1024n * 1024n ||
      !/^projects\/[\w-]+\/media\/[\w-]+\.webp$/.test(media.storageKey)) return null;
  const object = await storageClient.send(new GetObjectCommand({
    Bucket: getBucketName(), Key: media.storageKey,
  }), { abortSignal: AbortSignal.timeout(usage === "email" ? 2500 : 6000) });
  if (!object.Body || object.ContentLength !== Number(media.fileSizeBytes)) {
    if (object.Body && "destroy" in object.Body) object.Body.destroy();
    return null;
  }
  const image = sharp(await object.Body.transformToByteArray(), { limitInputPixels: 2_000_000 });
  if (usage === "email") image.resize(104, 104, { withoutEnlargement: true });
  return image.flatten({ background: "#fff7eb" }).jpeg({ quality: 85 }).toBuffer();
}

export async function socialImage(media: ImageSource | null) {
  const headers = socialHeaders;
  const image = await readProjectJpeg(media, "social");
  if (!image) return new Response(null, { status: 404, headers });
  return new Response(new Uint8Array(image), { headers: { ...headers, "Content-Type": "image/jpeg" } });
}
