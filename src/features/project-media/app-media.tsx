/* eslint-disable @next/next/no-img-element -- Private, short-lived URLs must not enter the shared image optimizer cache. */
import { AppWindow } from "lucide-react";
import { cn } from "@/src/lib/utils";
import type { ProjectMediaItem } from "./types";
import { PrivateMediaImage } from "./private-media-image";
import { ScreenshotRail, type ScreenshotLoading } from "./screenshot-rail";

export function AppIcon({ media, name, className, lazy }: { media: ProjectMediaItem[]; name: string; className?: string; lazy?: boolean }) {
  const icon = media.find((item) => item.kind === "ICON");
  return <div className={cn("flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-border bg-surface text-muted-foreground", className)}>
    {icon ? <PrivateMediaImage key={`${icon.id}:${icon.url}`} id={icon.id} src={icon.url} alt={`${name} icon`} width={icon.width} height={icon.height} lazy={lazy} className="size-full object-cover" fallback={<AppWindow className="size-7" role="img" aria-label={`${name} app`} />} />
      : <AppWindow className="size-7" role="img" aria-label={`${name} app`} />}
  </div>;
}

export function AppBanner({ media, className }: { media: ProjectMediaItem[]; className?: string }) {
  const banner = media.find((item) => item.kind === "BANNER");
  return <div className={cn("aspect-[2/1] w-full overflow-hidden rounded-2xl bg-surface", className)}>
    {banner ? <PrivateMediaImage key={`${banner.id}:${banner.url}`} id={banner.id} src={banner.url} alt="" width={banner.width} height={banner.height} className="size-full object-cover"
      fallback={<img src="/images/workspace-atmosphere.png" alt="" width={1600} height={900} className="size-full object-cover" />} />
      : <img src="/images/workspace-atmosphere.png" alt="" width={1600} height={900} className="size-full object-cover" />}
  </div>;
}

export function AppScreenshots({ media, loading }: { media: ProjectMediaItem[]; loading?: ScreenshotLoading }) {
  const screenshots = media.filter((item) => item.kind === "SCREENSHOT").sort((a, b) => a.position - b.position);
  if (!screenshots.length) return null;
  return <ScreenshotRail items={screenshots} loading={loading} />;
}
