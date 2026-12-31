"use client";

import { ChevronLeft, ChevronRight, Maximize2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { ScreenshotImage, ScreenshotViewer, type Screenshot } from "./screenshot-viewer";

// Native lazy loading may still fetch an entire offscreen horizontal gallery.
// The button's aspect ratio reserves the final space without loading its image.
function DeferredShot({ item, index }: { item: Screenshot; index: number }) {
  const [visible, setVisible] = useState(false);
  const image = <ScreenshotImage item={item} index={index} lazy />;
  if (visible) return image;
  return <>
    <span aria-hidden="true" className="absolute inset-0 bg-muted motion-safe:animate-pulse" ref={element => {
      if (!element) return;
      if (!window.IntersectionObserver) { setVisible(true); return; }
      const observer = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) setVisible(true);
      }, { rootMargin: "160px 0px" });
      observer.observe(element);
      return () => observer.disconnect();
    }} />
    <noscript>{image}</noscript>
  </>;
}

export type ScreenshotLoading = "eager" | "lazy" | "visible";

export function ScreenshotRail({ items, loading = "lazy", compactLabel }: {
  items: Screenshot[]; loading?: ScreenshotLoading; compactLabel?: string;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const id = useId();
  const [selected, setSelected] = useState<number | null>(null);
  const [edges, setEdges] = useState({ previous: false, next: false });

  useEffect(() => {
    const element = rail.current!;
    const update = () => {
      const previous = element.scrollLeft > 1;
      const next = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
      setEdges(old => old.previous === previous && old.next === next ? old : { previous, next });
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    observer.observe(element.firstElementChild!);
    element.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", update);
    };
  }, []);

  function move(direction: number) {
    const element = rail.current!;
    element.scrollBy({ left: direction * element.clientWidth * 0.85 });
  }

  const scrollable = edges.previous || edges.next;
  const control = "grid size-10 place-items-center rounded-full border border-border hover:bg-surface disabled:opacity-40 enabled:cursor-pointer";
  return <section className={`min-w-0 [container-type:inline-size] ${compactLabel ? "pb-2" : "border-t border-border py-4"}`} aria-labelledby={id}>
    <div className={compactLabel ? "flex justify-end" : "mb-2 flex min-h-10 items-center justify-between gap-2"}>
      {compactLabel ? <span id={id} className="sr-only">{compactLabel}</span> :
        <h2 id={id} className="text-lg font-bold">App screenshots</h2>}
      {scrollable && <div className={compactLabel ? "mb-2 flex gap-2" : "flex gap-2"}>
        <button className={control} type="button" aria-label="Previous screenshots" disabled={!edges.previous} onClick={() => move(-1)}>
          <ChevronLeft className="size-5" aria-hidden="true" />
        </button>
        <button className={control} type="button" aria-label="Next screenshots" disabled={!edges.next} onClick={() => move(1)}>
          <ChevronRight className="size-5" aria-hidden="true" />
        </button>
      </div>}
    </div>
    <div ref={rail} role="group" aria-labelledby={id} tabIndex={scrollable ? 0 : undefined}
      className="snap-x snap-mandatory overflow-x-auto overscroll-x-contain rounded-xl pb-1 motion-safe:scroll-smooth [scrollbar-width:thin]">
      <div className="flex w-max items-center gap-2.5 [--shot-height:14rem] sm:[--shot-height:17rem]">
        {items.map((item, index) => (
          <button key={item.id} type="button" aria-haspopup="dialog" aria-label={`View screenshot ${index + 1} full screen`}
            onClick={() => setSelected(index)}
            style={{ aspectRatio: `${item.width} / ${item.height}`, width: `min(100cqw, 40rem, calc(var(--shot-height) * ${item.width / item.height}))` }}
            className="group relative grid shrink-0 snap-start cursor-zoom-in place-items-center overflow-hidden rounded-xl bg-surface focus-visible:-outline-offset-4">
            {loading === "visible" ? <DeferredShot item={item} index={index} /> :
              <ScreenshotImage item={item} index={index} lazy={loading === "lazy"} />}
            <span aria-hidden="true" className="absolute right-2 bottom-2 rounded-full bg-black/70 p-2 text-white transition-opacity [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
              <Maximize2 className="size-4" />
            </span>
          </button>
        ))}
      </div>
    </div>
    {selected !== null && <ScreenshotViewer items={items} initialIndex={selected} onDismiss={() => setSelected(null)} />}
  </section>;
}
