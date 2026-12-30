"use client";

import { useState, type ReactNode } from "react";
import styles from "./listing-media.module.css";

type ImageProps = {
  src?: string | null;
  alt?: string;
  className: string;
  fallback?: ReactNode;
};

function ListingImage({ src, alt = "", className, fallback = null }: ImageProps) {
  const [failed, setFailed] = useState(false);
  if (!src || !/^https:\/\//i.test(src) || failed) return fallback;

  // Store media stays on the publisher's host, outside the Next image proxy.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} className={className} loading="lazy" decoding="async"
    referrerPolicy="no-referrer" onError={() => setFailed(true)} ref={image => {
      // An SSR image can fail before hydration attaches the error handler.
      if (image?.complete && !image.naturalWidth) setFailed(true);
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

export function ListingDetails({ description, screenshots }: {
  description?: string | null; screenshots?: string[];
}) {
  return <>
    {description && <p dir="auto" className="line-clamp-3 text-sm leading-6 text-muted-foreground">{description}</p>}
    {!!screenshots?.length && <details className="min-w-0 text-sm">
      <summary className="w-fit cursor-pointer py-1 font-semibold text-brand">Store screenshots</summary>
      <div role="group" aria-label="Store screenshots" tabIndex={0}
        className="mt-2 flex snap-x gap-2 overflow-x-auto overscroll-x-contain rounded-xl pb-1 [scrollbar-width:thin]">
        {Array.from(new Set(screenshots)).map((src, index) => <ListingImage key={src} src={src} alt={`Store screenshot ${index + 1}`}
          className="h-48 w-auto max-w-full shrink-0 snap-start rounded-xl bg-surface object-contain sm:h-56" />)}
        <p className="hidden text-muted-foreground only:block">Screenshots unavailable.</p>
      </div>
    </details>}
  </>;
}
