import type { BetaListing, Prisma, Release } from "@prisma/client";
import { categories } from "@/src/features/betas/catalog";
import type { EmailApp } from "@/src/lib/email-template";

// Public labels are user input, not a way to insert a link or header into a service email.
export function emailLabel(value: string) {
  const label = value.trim().replace(/ +/g, " ");
  if (label.length > 80 || /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}<>@/\\]|www\.|[\p{L}\d-]+\.(?!skr\b)\p{L}{2,}\b/iu.test(label)) return "";
  return label;
}

export const listingFields = { name: true, category: true, publisherName: true, mediaIds: true } as const;

export async function emailApp(
  db: Prisma.TransactionClient,
  listing: Pick<BetaListing, keyof typeof listingFields>,
  release: Pick<Release, "projectId" | "versionName">,
): Promise<EmailApp> {
  const name = emailLabel(listing.name) || "Public beta";
  const version = emailLabel(release.versionName);
  const app: EmailApp = {
    label: [name, version && "v" + version.replace(/^v(?=\d)/i, "")].filter(Boolean).join(" "),
    details: [categories[listing.category], emailLabel(listing.publisherName)].filter(Boolean).join(" · "),
  };
  if (!listing.mediaIds.length) return app;
  // Only the icon submitted for this listing, never a later replacement or a signed storage URL.
  const icon = await db.projectMedia.findFirst({
    where: {
      id: { in: listing.mediaIds }, projectId: release.projectId, kind: "ICON", status: "READY",
      deletedAt: null, project: { deletedAt: null },
    },
    select: { storageKey: true, fileSizeBytes: true },
  });
  if (icon) {
    try {
      const { readProjectJpeg } = await import("@/src/features/project-media/social-image");
      app.icon = await readProjectJpeg(icon, "email") ?? undefined;
    } catch {
      // Artwork is optional. A storage outage must not delay a decision.
    }
  }
  return app;
}
