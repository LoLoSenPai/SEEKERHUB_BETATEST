import type { Metadata } from "next";
import { BRAND_NAME } from "./brand";
import { getClientEnv } from "./env";

export const publicCardSize = { width: 1200, height: 630 };

const pages = {
  home: {
    path: "/",
    title: "SeekerHub | Public and private Android betas",
    description: "Run public or private Android betas with the Solana Mobile community. Collect feedback on each build and ask testers to retest fixes.",
    alt: "SeekerHub: Public and private Android betas. Get feedback and retest fixes. The mascot holds a phone above a turquoise horizon.",
  },
  explore: {
    path: "/explore",
    title: "Explore public Android betas | SeekerHub",
    description: "Discover Android apps and games from the Solana Mobile community. Join a public beta, send feedback to the developer and retest fixes.",
    alt: "Explore public Android betas on SeekerHub. The mascot looks through binoculars for new apps and games to test.",
  },
};

export function publicShareMetadata(page: keyof typeof pages): Metadata {
  const { path, title, description, alt } = pages[page];
  const url = new URL(path, getClientEnv().NEXT_PUBLIC_APP_URL);
  const image = {
    url: new URL(`/social/${page}-classic.png`, url).href,
    ...publicCardSize,
    type: "image/png",
    alt,
  };
  const share = { title, description, images: [image] };
  return {
    title, description,
    openGraph: { type: "website", siteName: BRAND_NAME, url: url.href, ...share },
    twitter: { card: "summary_large_image", ...share },
  };
}
