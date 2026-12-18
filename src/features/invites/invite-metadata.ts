import type { Metadata } from "next";
import type { ProjectMediaItem } from "@/src/features/project-media/types";
import type { getInvitePreview } from "@/src/features/projects/queries";
import type { getInviteWalletRequirements } from "@/src/features/wallet/invite-wallet-requirements";
import { BRAND_ICON_PATH, BRAND_NAME } from "@/src/lib/brand";
import { getClientEnv } from "@/src/lib/env";
import { formatBytes } from "@/src/lib/utils";
import { inviteImagePath } from "./preview-image";

type OpenInvite = Extract<Awaited<ReturnType<typeof getInvitePreview>>, { isFull: false }>;

function shortText(value: string, limit: number) {
  const text = Array.from(value.replace(/\s+/g, " ").trim());
  return text.length > limit ? text.slice(0, limit - 3).join("").trimEnd() + "..." : text.join("");
}

export function inviteMetadata(
  { id, project, release }: OpenInvite,
  requirements: ReturnType<typeof getInviteWalletRequirements>,
  media: ProjectMediaItem[],
): Metadata {
  const name = shortText(project.name, 64);
  const version = release ? shortText(release.versionName, 24).replace(/^v(?=\d)/i, "") : "";
  const title = `${name}${version ? ` v${version}` : ""} | Android beta`;
  const access = requirements.seekerRequired ? "Seeker Genesis Token (SGT) required"
    : requirements.walletRequired ? "Solana wallet required"
    : requirements.walletRecommended ? "Some builds require a wallet" : "Guest access available";
  const publisher = project.publisherName && shortText(project.publisherName, 40);
  const summary = [
    (release ? "APK" : "Beta invite") + (publisher ? ` by ${publisher}` : ""),
    release?.buildAsset && formatBytes(release.buildAsset.fileSizeBytes),
    access,
  ].filter(Boolean).join(" · ");
  const description = project.description?.trim()
    ? `${summary}. ${shortText(project.description, 100)}` : `${summary}.`;
  const art = media.find(item => item.kind === "BANNER") ?? media.find(item => item.kind === "ICON");
  const image = {
    url: new URL(art ? inviteImagePath(id, art.id) : BRAND_ICON_PATH, getClientEnv().NEXT_PUBLIC_APP_URL).href,
    alt: art ? `${name} ${art.kind === "BANNER" ? "banner" : "icon"}` : BRAND_NAME,
    type: art ? "image/jpeg" : "image/png",
    width: art?.width ?? 512, height: art?.height ?? 512,
  };
  return {
    title: `${title} | ${BRAND_NAME}`,
    description,
    robots: { index: false, follow: false },
    openGraph: { type: "website", siteName: BRAND_NAME, title, description, images: [image] },
    twitter: { card: art?.kind === "BANNER" ? "summary_large_image" : "summary", title, description, images: [image] },
  };
}
