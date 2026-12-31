"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ScreenshotRail } from "@/src/features/project-media/screenshot-rail";
import styles from "./listing-media.module.css";

type Dimensions = { width: number; height: number };
type ImageProps = {
  src?: string | null;
  alt?: string;
  className: string;
  fallback?: ReactNode;
  onDimensions?: (size: Dimensions | null) => void;
};

function ListingImage({ src, alt = "", className, fallback = null, onDimensions }: ImageProps) {
  const [failed, setFailed] = useState(false);
  const settled = useRef(false);
  if (!src || !/^https:\/\//i.test(src) || failed) return fallback;

  function settle(image: HTMLImageElement | null) {
    if (settled.current) return;
    settled.current = true;
    if (!image?.naturalWidth || !image.naturalHeight) {
      setFailed(true);
      onDimensions?.(null);
    } else {
      onDimensions?.({ width: image.naturalWidth, height: image.naturalHeight });
    }
  }

  // Store media stays on the publisher's host, outside the Next image proxy.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} className={className} loading="lazy" decoding="async"
    referrerPolicy="no-referrer" onLoad={event => settle(event.currentTarget)}
    onError={() => settle(null)} ref={image => {
      // SSR images can finish before hydration attaches the event handlers.
      if (image?.complete) settle(image);
    }} />;
}

export function ListingIcon({ src, name, className = "" }: { src?: string | null; name: string; className?: string }) {
  const icon = `${styles.icon} ${className}`;
  return <ListingImage key={src} src={src} className={icon}
    fallback={<span className={icon} aria-hidden>{Array.from(name)[0]}</span>} />;
}

export function ListingBanner({ src, card = false }: { src?: string | null; card?: boolean }) {
  return <ListingImage key={src} src={src} className={card
    ? "aspect-[2/1] w-full shrink-0 object-cover"
    : "aspect-[2/1] w-full rounded-xl object-contain"} />;
}

function ListingDescription({ text }: { text: string }) {
  const id = useId();
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [truncated, setTruncated] = useState(false);

  useEffect(() => {
    if (expanded) return;
    const element = paragraph.current!;
    const measure = () => setTruncated(element.scrollHeight > element.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded]);

  return <div className="min-w-0 basis-full">
    <p ref={paragraph} id={id} dir="auto"
      className={`text-sm leading-6 whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere] ${expanded ? "" : "line-clamp-3"}`}>{text}</p>
    {(truncated || expanded) && <button type="button" aria-expanded={expanded} aria-controls={id}
      className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded text-sm font-semibold text-brand hover:underline focus-visible:outline-brand"
      onClick={() => setExpanded(value => !value)}>
      {expanded ? "Show less" : "Read more"}
      <ChevronDown aria-hidden size={16} className={`motion-safe:transition-transform ${expanded ? "rotate-180" : ""}`} />
    </button>}
  </div>;
}

// Match the Store evidence allowlist in verification.ts without importing server code.
function isStoreScreenshot(src: string) {
  return typeof src === "string" && src.length <= 2048 &&
    /^https:\/\/(?:r2\.)?(?:solanaappstore|solanamobiledappstore)\.com\/[A-Za-z0-9_./-]+$/.test(src);
}

function ListingScreenshots({ sources }: { sources: string[] }) {
  const [sizes, setSizes] = useState<Record<string, Dimensions | null>>({});
  function recordSize(src: string, size: Dimensions | null) {
    setSizes(previous => {
      // The thumbnail and dialog can finish in either order. Never retry a failed image.
      if (previous[src] === null || (previous[src] && size)) return previous;
      return { ...previous, [src]: size };
    });
  }

  const items = sources.filter(src => sizes[src] !== null).map((src, index) => ({
    id: src,
    // Reserve a phone-sized slot until the lazy image supplies its own ratio.
    ...(sizes[src] ?? { width: 9, height: 16 }),
    image: <ListingImage key={src} src={src} alt={`Store screenshot ${index + 1}`} className="size-full object-contain"
      onDimensions={size => recordSize(src, size)} />,
  }));
  return <details className="clear-both min-w-0 text-sm open:basis-full">
    <summary className="min-h-11 w-fit cursor-pointer py-1 font-semibold text-brand hover:underline">Store screenshots</summary>
    {items.length ? <ScreenshotRail items={items} compactLabel="Store image gallery" /> :
      <p role="status" className="text-muted-foreground">Screenshots unavailable.</p>}
  </details>;
}

export function ListingDetails({ description, screenshots }: {
  description?: string | null; screenshots?: string[];
}) {
  return <>
    {description && <ListingDescription key={description} text={description} />}
    {!!screenshots?.length && <ListingScreenshots sources={Array.from(new Set(screenshots.filter(isStoreScreenshot))).slice(0, 8)} />}
  </>;
}
