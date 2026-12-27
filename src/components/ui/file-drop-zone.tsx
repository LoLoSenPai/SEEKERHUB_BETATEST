"use client";

import { useEffect, useState, type DragEvent as ReactDragEvent, type ReactNode } from "react";
import { cn } from "@/src/lib/utils";

// Files are protected until drop; types are available during dragover.
function hasFiles(transfer: DataTransfer | null) {
  return transfer?.types.includes("Files");
}

export function FileDropZone({ disabled, onFiles, className, children }: {
  disabled: boolean; onFiles: (files: FileList) => void; className: string; children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  const active = over && !disabled;

  useEffect(() => {
    // A missed or disabled target must not open the file in place of the form.
    function preventNavigation(event: DragEvent) {
      if (!hasFiles(event.dataTransfer)) return;
      if (!event.defaultPrevented && event.dataTransfer) event.dataTransfer.dropEffect = "none";
      event.preventDefault();
      if (event.type === "drop") setOver(false);
    }
    window.addEventListener("dragover", preventNavigation);
    window.addEventListener("drop", preventNavigation);
    return () => {
      window.removeEventListener("dragover", preventNavigation);
      window.removeEventListener("drop", preventNavigation);
    };
  }, []);

  function dragOver(event: ReactDragEvent) {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = disabled ? "none" : "copy";
    setOver(!disabled);
  }

  return <div data-file-drag={active} className={cn(className, active && "ring-2 ring-brand ring-offset-2 ring-offset-card")}
    onDragEnter={dragOver} onDragOver={dragOver}
    onDragLeave={event => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      setOver(false);
    }}
    onDrop={event => {
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      setOver(false);
      if (!disabled && event.dataTransfer.files.length) onFiles(event.dataTransfer.files);
    }}>
    {children}
  </div>;
}
