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
    <header className="min-w-0">
      <Link
        href={backHref}
        aria-label={backHref === "/tester" ? "Back to My betas" : "Back to SeekerHub"}
        className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {backHref === "/tester" ? "My betas" : "SeekerHub"}
      </Link>
      <div className="flex items-start gap-3 [overflow-wrap:anywhere] sm:gap-5">
        <AppIcon media={media} name={project.name} className="size-16 rounded-[22%] sm:size-22" />
        <div className="min-w-0">
          <h1 className={`${styles.display} text-[clamp(1.625rem,7vw,2.5rem)]`}>{project.name}</h1>
          {project.publisherName && <p className="mt-1 font-medium text-muted-foreground">By {project.publisherName}</p>}
          {(version || size) && (
            <p className="mt-1 text-sm font-semibold tabular-nums">
              {version && `Build ${version}`}{version && size && " · "}{size}
            </p>
          )}
        </div>
      </div>
      {hasBanner && <AppBanner media={media} className="mt-4 max-h-60 rounded-xl" />}
    </header>
  );
}
