import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AppBanner, AppIcon } from "@/src/features/project-media/app-media";
import type { ProjectMediaItem } from "@/src/features/project-media/types";
import styles from "./beta.module.css";

type BetaHeroProps = {
  project: { name: string; publisherName?: string | null };
  media: ProjectMediaItem[];
  version?: string | null;
  size?: string;
  backHref: "/" | "/tester";
};

export function BetaHero({ project, media, version, size, backHref }: BetaHeroProps) {
  const hasBanner = media.some(item => item.kind === "BANNER");
  return (
    <header>
      <div className={hasBanner ? "relative -mx-4 sm:mx-0" : "flex items-center gap-4 py-4"}>
        {hasBanner && <AppBanner media={media} className="aspect-[5/3] max-h-80 rounded-none sm:rounded-3xl" />}
        <Link
          href={backHref}
          aria-label={backHref === "/tester" ? "Back to My betas" : "Back to SeekerHub"}
          className={`grid size-11 shrink-0 place-items-center rounded-full bg-background text-foreground shadow-sm hover:text-brand ${hasBanner ? "absolute top-4 left-4" : "border border-border"}`}
        >
          <ArrowLeft className="size-5" aria-hidden="true" />
        </Link>
        {!hasBanner && <span className="text-sm font-semibold text-muted-foreground">{backHref === "/tester" ? "Android beta" : "Private Android beta"}</span>}
      </div>
      <div className="px-1">
        <AppIcon
          media={media}
          name={project.name}
          className={`relative size-20 rounded-[22%] border-[3px] border-background shadow-md sm:size-24 ${hasBanner ? "-mt-9 sm:-mt-11" : ""}`}
        />
        <div className="mt-3 flex items-start justify-between gap-3 [overflow-wrap:anywhere]">
          <div className="min-w-0">
            <h1 className={`${styles.display} text-[clamp(2rem,9vw,2.875rem)]`}>{project.name}</h1>
            {project.publisherName && <p className="mt-1 text-base font-medium sm:text-lg">By {project.publisherName}</p>}
          </div>
          {(version || size) && (
            <div className="max-w-[35%] shrink-0 pt-1 text-right text-sm font-medium leading-5 tabular-nums sm:text-base">
              {version && <p>v{version}</p>}
              {size && <p>{size}</p>}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
