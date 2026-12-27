"use client";

import { useRef, useState } from "react";
import { Download, MessageSquare } from "lucide-react";
import { Button, buttonVariants } from "@/src/components/ui/button";
import { FeedbackForm, type FeedbackFormProps } from "@/src/features/feedback/feedback-form";
import { cn } from "@/src/lib/utils";

const actionStyle = "h-auto min-h-12 gap-1.5 rounded-lg px-2 py-3 text-sm font-bold tracking-tight sm:gap-2 sm:text-base";

export function ReleaseActions({ releaseId, feedback, ...options }: FeedbackFormProps & { feedback: boolean }) {
  const [open, setOpen] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  return <>
    <div className="sticky top-0 z-10 -mx-1 mt-2 flex flex-wrap gap-2 bg-background/95 px-1 py-3 backdrop-blur-md">
      <a href={`/api/downloads/${releaseId}`} aria-describedby="apk-request" className={cn(buttonVariants({ size: "lg" }), actionStyle, "flex-[1.3]")}>
        <Download className="size-4 shrink-0 sm:size-5" aria-hidden="true" />Download APK
      </a>
      {feedback && <Button variant="outline" size="lg" className={`${actionStyle} flex-1 border-foreground/50 aria-expanded:border-brand aria-expanded:bg-brand-soft`}
        aria-controls="send-feedback" aria-expanded={open}
        aria-label={open ? "Hide form" : "Give feedback"}
        onClick={() => {
          setOpen(!open);
          if (!open) requestAnimationFrame(() => { title.current?.focus(); title.current?.scrollIntoView({ block: "start" }); });
        }}><MessageSquare className="size-4 shrink-0 sm:size-5" aria-hidden="true" />{open ? "Hide form" : "Feedback"}</Button>}
    </div>
    <p id="apk-request" className="text-sm leading-5 text-muted-foreground">
      SeekerHub records the APK request, not whether the download finishes.
    </p>
    {feedback && <section id="send-feedback" hidden={!open} className="mt-4 border-y border-border py-5">
      <h2 ref={title} tabIndex={-1} className="mb-3 scroll-mt-28 text-xl font-bold outline-none">Your feedback</h2>
      {options.versions.length > 1 && <p className="mb-3 text-sm text-muted-foreground">Choose the build you tested, even if you requested a newer APK.</p>}
      <FeedbackForm releaseId={releaseId} {...options} />
    </section>}
  </>;
}
