"use client";

import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PrivateMediaImage } from "./private-media-image";
import type { ProjectMediaItem } from "./types";

// Caller-rendered images (demo and Store) never use the private URL refresh path.
export type Screenshot = ProjectMediaItem | { id: string; width: number; height: number; image: ReactNode };
type Props = { items: Screenshot[]; initialIndex: number; onDismiss: () => void };
const control = "absolute grid size-11 place-items-center rounded-full bg-white/10 hover:bg-white/20 focus-visible:outline-cyan-300";

export function ScreenshotImage({ item, index, lazy = false }: { item: Screenshot; index: number; lazy?: boolean }) {
  if ("image" in item) return item.image;
  return <PrivateMediaImage key={`${item.id}:${item.url}`} id={item.id} src={item.url} width={item.width} height={item.height}
    alt={`App screenshot ${index + 1}`} className="size-full object-contain" lazy={lazy}
    fallback={<span className="grid size-full place-items-center text-center text-sm">Screenshot unavailable</span>} />;
}

export function ScreenshotViewer({ items, initialIndex, onDismiss }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  // A failed thumbnail may disappear while a different image is open.
  const [current, setCurrent] = useState(items[initialIndex]?.id);
  const index = Math.max(0, items.findIndex(item => item.id === current));

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  function move(direction: number) {
    setCurrent(items[(index + direction + items.length) % items.length].id);
  }

  return <dialog ref={dialog} aria-label="Screenshot viewer" onCancel={event => {
    event.preventDefault();
    event.stopPropagation();
    onDismiss();
  }}
    className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden overscroll-contain bg-[#05080b] p-0 text-white backdrop:bg-black"
    onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        move(event.key === "ArrowLeft" ? -1 : 1);
      }
    }}>
    <div className="relative size-full select-none py-16 landscape:px-16 landscape:py-0 [touch-action:pan-y_pinch-zoom]"
      onTouchStart={({ touches }) => {
        start.current = touches.length === 1 ? { x: touches[0].clientX, y: touches[0].clientY } : null;
      }}
      onTouchCancel={() => { start.current = null; }}
      onTouchEnd={({ changedTouches }) => {
        const origin = start.current;
        start.current = null;
        if (!origin || (window.visualViewport?.scale ?? 1) > 1) return;
        const dx = changedTouches[0].clientX - origin.x;
        const dy = changedTouches[0].clientY - origin.y;
        if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy)) move(dx < 0 ? 1 : -1);
      }}>
      <button type="button" aria-label="Close screenshot viewer" onClick={onDismiss} className={`${control} top-2.5 right-2.5`}>
        <X aria-hidden="true" size={22} />
      </button>
      <ScreenshotImage item={items[index]} index={index} />
      {items.length > 1 && <>
        <span role="status" aria-atomic="true" className="absolute top-2.5 left-2.5 grid h-11 min-w-11 place-items-center text-sm font-medium tabular-nums">
          {index + 1} / {items.length}
        </span>
        <button type="button" aria-label="Previous screenshot" onClick={() => move(-1)}
          className={`${control} bottom-2.5 left-[calc(50%-3.5rem)] landscape:top-1/2 landscape:left-2.5 landscape:-translate-y-1/2`}>
          <ChevronLeft aria-hidden="true" />
        </button>
        <button type="button" aria-label="Next screenshot" onClick={() => move(1)}
          className={`${control} right-[calc(50%-3.5rem)] bottom-2.5 landscape:top-1/2 landscape:right-2.5 landscape:-translate-y-1/2`}>
          <ChevronRight aria-hidden="true" />
        </button>
      </>}
    </div>
  </dialog>;
}
