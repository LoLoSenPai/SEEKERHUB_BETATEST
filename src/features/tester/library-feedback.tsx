import type { FeedbackReport } from "@prisma/client";
import { MessageSquare, RotateCw } from "lucide-react";
import Link from "next/link";
import { hasUnreadReply } from "@/src/features/feedback/feedback";
import { cn } from "@/src/lib/utils";

type Thread = Pick<FeedbackReport, "id" | "title" | "status" | "repliedAt" | "replyReadAt">;

export function threadPriority(thread: Thread) {
  return (thread.status === "READY_TO_RETEST" ? 2 : 0) + Number(hasUnreadReply(thread));
}

// Both queries return newest first. Keep that order within each priority.
export function prioritizeThreads<T extends Thread>(threads: T[]) {
  return threads.toSorted((a, b) => threadPriority(b) - threadPriority(a));
}

function ThreadLink({ thread, showTitle }: { thread: Thread; showTitle: boolean }) {
  const retest = thread.status === "READY_TO_RETEST";
  const unread = hasUnreadReply(thread);
  const Icon = retest ? RotateCw : MessageSquare;
  return (
    <Link href={"/tester/feedback#" + thread.id} className={cn(
      "flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold hover:bg-muted",
      retest || unread ? "bg-brand-soft" : "text-muted-foreground",
    )}>
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0">
        {retest ? "Review retest request" : unread ? "1 unread builder reply" : "My messages"}
        {retest && unread && <span className="block text-xs">1 unread builder update</span>}
        {showTitle && <span className="block truncate text-xs font-normal">{thread.title}</span>}
      </span>
    </Link>
  );
}

export function LibraryFeedback({ threads }: { threads: Thread[] }) {
  if (!threads.length) return null;
  const pending = threads.filter(thread => threadPriority(thread) > 0);
  const visible = pending.length ? pending.slice(0, 2) : [threads[0]];
  return (
    <div className="mx-5 grid gap-1 border-t border-border py-3">
      {visible.map(thread => <ThreadLink key={thread.id} thread={thread} showTitle={pending.length > 1} />)}
      {pending.length > visible.length && (
        <details>
          <summary className="cursor-pointer px-3 py-3 text-sm font-semibold">More messages ({pending.length - visible.length})</summary>
          <div className="grid gap-1">
            {pending.slice(visible.length).map(thread => <ThreadLink key={thread.id} thread={thread} showTitle />)}
          </div>
        </details>
      )}
    </div>
  );
}
