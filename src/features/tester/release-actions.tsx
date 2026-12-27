"use client";

import { useRef, useState } from "react";
import { Download, MessageSquare } from "lucide-react";
import { Button, buttonVariants } from "@/src/components/ui/button";
import { FeedbackForm, type FeedbackFormProps } from "@/src/features/feedback/feedback-form";

const actionStyle = "h-auto min-h-12 gap-2 rounded-2xl px-2 py-3 text-[clamp(0.875rem,4vw,1.0625rem)] font-bold tracking-tight whitespace-nowrap";

export function ReleaseActions({ releaseId, feedback, ...options }: FeedbackFormProps & { feedback: boolean }) {
  const [open, setOpen] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  return <>
    <div className="sticky top-0 z-10 -mx-1 mt-2 flex flex-wrap gap-2 bg-background/95 px-1 py-3 backdrop-blur-md">
      <a href={`/api/downloads/${releaseId}`} className={buttonVariants({ size: "lg", className: `${actionStyle} flex-[1.25]` })}>
        <Download className="size-5 shrink-0" aria-hidden="true" />Download APK
      </a>
      {feedback && <Button variant="ghost" size="lg" className={`${actionStyle} flex-1 bg-brand-soft hover:bg-brand-soft hover:opacity-85`}
        aria-controls="send-feedback" aria-expanded={open}
        aria-label={open ? "Hide form" : "Give feedback"}
        onClick={() => {
          setOpen(!open);
          if (!open) requestAnimationFrame(() => { title.current?.focus(); title.current?.scrollIntoView({ block: "start" }); });
        }}><MessageSquare className="size-5 shrink-0" aria-hidden="true" />{open ? "Hide form" : "Feedback"}</Button>}
    </div>
    {feedback && <section id="send-feedback" hidden={!open} className="mb-4 rounded-2xl border border-border bg-card p-4 sm:p-6">
      <h2 ref={title} tabIndex={-1} className="mb-4 scroll-mt-24 text-lg font-bold outline-none">Your feedback</h2>
      <FeedbackForm releaseId={releaseId} {...options} />
    </section>}
  </>;
}
