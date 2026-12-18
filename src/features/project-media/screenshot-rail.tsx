"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export function ScreenshotRail({ children }: { children: ReactNode }) {
  const rail = useRef<HTMLDivElement>(null);
  const id = useId();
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
  return <section className="min-w-0 border-t border-border py-4 [container-type:inline-size]" aria-labelledby={id}>
    <div className="mb-2 flex min-h-10 items-center justify-between gap-2">
      <h2 id={id} className="text-lg font-bold">App screenshots</h2>
      {scrollable && <div className="flex gap-2">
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
      <div className="flex w-max gap-2.5">{children}</div>
    </div>
  </section>;
}
