"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, ImageIcon, LockKeyhole, MessageSquarePlus, Store } from "lucide-react";
import { buttonVariants } from "@/src/components/ui/button";
import { NewFeedback, postLive, ThreadActions } from "./live-actions";
import { feedbackTypes as types } from "./game-links";
import { inboxPath } from "./live-navigation";
import { threadCapacity } from "./live-capacity";
import type { LivePage, LiveThread } from "./live-types";
import { ListingBanner, ListingDetails, ListingIcon } from "./listing-media";
import styles from "./live-view.module.css";

const statuses = {
  NEW: "Open", IN_PROGRESS: "In progress", READY_TO_RETEST: "Ready to retest",
  FIXED: "Fixed", CLOSED: "Closed",
} satisfies Record<LiveThread["status"], string>;

const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

function Timestamp({ value }: { value: string }) {
  return <time dateTime={value} className="text-xs text-muted-foreground">{date.format(new Date(value))} UTC</time>;
}

function AppIdentity({ data }: { data: LivePage }) {
  return <div className="flex min-w-0 items-center gap-3">
    <ListingIcon src={data.listingIcon} name={data.name} />
    <div className="min-w-0">
      <h1 className="text-2xl leading-tight font-bold sm:text-3xl" dir="auto">{data.name}</h1>
      <p className="mt-1 flex items-center gap-1.5 text-sm font-medium text-brand">
        <Store size={15} aria-hidden className="shrink-0" />
        <span>Solana dApp Store <span className="ml-1 inline-block font-mono text-xs">Version {data.versionName} ({data.versionCode})</span></span>
      </p>
    </div>
  </div>;
}

type ViewProps = { data: LivePage; children?: React.ReactNode };

function VisitorListing({ data, children }: ViewProps) {
  return <header className="grid grid-cols-1 gap-5 rounded-3xl border bg-linear-to-br from-brand-soft to-card p-4 sm:p-7">
    {data.listingBanner && <ListingBanner src={data.listingBanner} />}
    <div className="space-y-2">
      <AppIdentity data={data} />
      <p className="mt-4 text-sm leading-6 text-muted-foreground">Send a private message to the developer. It won’t appear as a public Store review.</p>
    </div>
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
      <a className={buttonVariants({ className: "w-full sm:w-auto" })} href={data.signInUrl}>Sign in to give feedback</a>
      {children}
    </div>
    <div className={styles.listing}>
      <ListingDetails description={data.listingDescription} screenshots={data.listingScreenshots} />
      <details>
        <summary>Android package</summary>
        <p className="pb-2 font-mono text-xs text-muted-foreground">{data.packageName}</p>
      </details>
    </div>
  </header>;
}

function ParticipantHeader({ data, children }: ViewProps) {
  return <header className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <Link href={data.backUrl} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-brand hover:underline">
        <ArrowLeft aria-hidden size={16} />Back
      </Link>
      {children}
    </div>
    <AppIdentity data={data} />
    <div className={styles.listing}>
      <details>
        <summary>App details</summary>
        <div className="space-y-2 pb-3">
          <p className="font-mono text-xs text-muted-foreground">{data.packageName}</p>
          {data.listingDescription && <p dir="auto" className="whitespace-pre-line text-sm leading-6">{data.listingDescription}</p>}
        </div>
      </details>
      <ListingDetails screenshots={data.listingScreenshots} />
    </div>
  </header>;
}

function useReadReceipt(liveId: string, { id, updatedAt, unread }: LiveThread) {
  const end = useRef<HTMLSpanElement>(null);
  const [readRevision, setReadRevision] = useState<string>();
  const pending = unread && readRevision !== updatedAt;
  useEffect(() => {
    const marker = end.current;
    if (!pending || !marker || !window.IntersectionObserver) return;
    let visible = false;
    let timer: number | undefined;
    let sending = false;
    const details = marker.closest("details");
    const viewing = () => visible && details?.open && document.visibilityState === "visible";
    function schedule() {
      window.clearTimeout(timer);
      if (sending || !viewing()) return;
      timer = window.setTimeout(() => {
        if (!viewing()) return;
        sending = true;
        void postLive(liveId, { payload: { action: "read", threadId: id, updatedAt } })
          .then(() => setReadRevision(updatedAt))
          .catch(() => { sending = false; }); // Keep unread; retry on the next viewing.
      }, 500);
    }
    const observer = new IntersectionObserver(entries => {
      visible = entries.at(-1)?.isIntersecting ?? false;
      schedule();
    });
    observer.observe(marker);
    details?.addEventListener("toggle", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      details?.removeEventListener("toggle", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [liveId, id, updatedAt, pending]);
  return { pending, end };
}

function Thread({ data, thread, first }: { data: LivePage; thread: LiveThread; first: boolean }) {
  const count = thread.messages.length;
  const receipt = useReadReceipt(data.id, thread);
  const retest = thread.status === "READY_TO_RETEST" && data.role === "tester";
  const capacity = threadCapacity(count);
  const focused = data.focusedId === thread.id;
  return <details id={"thread-" + thread.id} className={styles.card} open={first || focused}
    data-unread={receipt.pending || undefined} data-focused={focused || undefined}>
    <summary>
      <span className="grid min-w-0 flex-1 gap-1.5">
        <strong className="text-lg leading-snug" dir="auto">{thread.title}</strong>
        <span className="flex flex-wrap items-center gap-2 text-xs">
          {receipt.pending && <span className={styles.unread}>Unread</span>}
          <span className={styles.status} data-status={thread.status}>
            {retest ? "Retest now" : thread.status === "READY_TO_RETEST" ? "Awaiting retest" : statuses[thread.status]}
          </span>
          {thread.needsReply && !retest && (capacity.reply || data.role === "publisher") && <span className="font-semibold">Your turn</span>}
          {!capacity.reply && <span className="font-semibold">Reply limit reached</span>}
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="font-semibold">{types[thread.type]}</span>
          <span>{count} {count === 1 ? "update" : "updates"}</span>
          <Timestamp value={thread.updatedAt} />
          {thread.hasScreenshot && <ImageIcon aria-label="Screenshot attached" size={15} />}
        </span>
      </span>
      <ChevronDown aria-hidden size={18} />
    </summary>
    <div className={styles.content}>
      <ThreadActions data={data} thread={thread}>
        <Conversation data={data} thread={thread} end={receipt.end} />
      </ThreadActions>
    </div>
  </details>;
}

function Conversation({ data, thread, end }: { data: LivePage; thread: LiveThread; end: React.Ref<HTMLSpanElement> }) {
  const marker = <span aria-hidden ref={end} className="inline-block h-px w-px" />;
  const earlier = thread.messages.length > 5 ? thread.messages.length - 3 : 0;
  return <>
    <div className="space-y-2">
      <div className={styles.meta}>
        <strong>Tester</strong>
        <Timestamp value={thread.createdAt} />
      </div>
      <p dir="auto" className="whitespace-pre-wrap text-sm leading-6">{thread.description}{!thread.messages.length && marker}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs leading-5 text-muted-foreground">
        <span>Store at submission: {thread.versionName} ({thread.versionCode})</span>
        {thread.installedVersion && <span>Installed: <bdi>{thread.installedVersion}</bdi></span>}
      </div>
      {thread.hasScreenshot && <a className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-brand hover:underline"
        href={`/api/live/${encodeURIComponent(data.id)}/screenshots/${encodeURIComponent(thread.id)}`}
        target="_blank" rel="noopener noreferrer">
        <ImageIcon size={16} aria-hidden />View screenshot<span className="sr-only"> (opens in a new tab)</span>
      </a>}
    </div>
    {earlier > 0 && <details className={styles.history}>
      <summary>Show {earlier} earlier updates</summary>
      <Messages items={thread.messages.slice(0, earlier)} />
    </details>}
    {thread.messages.length > 0 && <Messages items={thread.messages.slice(earlier)} marker={marker} />}
  </>;
}

function Messages({ items, marker }: { items: LiveThread["messages"]; marker?: React.ReactNode }) {
  return <ol aria-label={marker ? "Replies" : "Earlier updates"} className="grid min-w-0 grid-cols-1 gap-3">
    {items.map(message => <li key={message.id} className={styles.message} data-author={message.author}>
      <div className={styles.meta}>
        <strong>{message.author === "BUILDER" ? "Publisher" : "Tester"}</strong>
        <Timestamp value={message.createdAt} />
      </div>
      <p dir="auto" className="mt-1 whitespace-pre-wrap text-sm leading-6">{message.body}{message === items.at(-1) && marker}</p>
    </li>)}
  </ol>;
}

export function LiveView({ data, children }: ViewProps) {
  if (data.role !== "tester" && data.role !== "publisher") return <div className="mx-auto max-w-3xl px-4 py-5 [overflow-wrap:anywhere] sm:px-6 sm:py-8">
    <VisitorListing data={data}>{children}</VisitorListing>
  </div>;

  const canCreate = data.role === "tester" && data.canSubmitFeedback;
  const filters = [
    [undefined, "All"], ["unread", "Unread only"], ["needsReply", data.role === "publisher" ? "To reply" : "Your turn"],
    ["retests", "Retests"],
  ] as const;
  return <div key={data.id + ":" + data.role} className="mx-auto max-w-3xl space-y-4 px-4 pt-1 pb-10 [overflow-wrap:anywhere] sm:px-6 sm:pt-3">
    <ParticipantHeader data={data}>{children}</ParticipantHeader>
    <div className="space-y-3">
      <p className="flex items-start gap-2 text-sm leading-5 text-muted-foreground">
        <LockKeyhole size={15} aria-hidden className="mt-0.5 shrink-0 text-brand" />
        <span><strong className="text-foreground">Private, not a Store review. </strong>
          {data.role === "publisher" ? "Each tester sees only their own conversation. You and your authorized AI assistant can read messages and screenshots." :
            "You and the publisher can read this thread. The publisher may use an AI assistant to read messages and screenshots and reply."}
        </span>
      </p>
      {canCreate && <details className={`${styles.card} ${styles.composer}`} open={!!data.entry || (!data.inbox && !data.threads.length)}>
        <summary>
          <MessageSquarePlus aria-hidden size={20} className="text-brand" />
          <h2 className="flex-1 text-lg font-bold">New feedback</h2>
          <ChevronDown aria-hidden size={18} />
        </summary>
        <div className={styles.content}><NewFeedback data={data} /></div>
      </details>}
      {(!canCreate || data.inbox || data.threads.length > 0) && <section aria-labelledby="live-threads" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <h2 id="live-threads" className="text-xl font-bold">{data.role === "publisher" ? "Feedback threads" : "Your threads"}</h2>
          <nav aria-label="Filter threads" className={styles.filters}>
            {filters.map(([filter, title]) => <Link key={title} prefetch={false}
              href={inboxPath({ id: data.id, inbox: filter })}
              aria-current={filter === data.inbox ? "page" : undefined}>
              {title}
            </Link>)}
          </nav>
        </div>
        {data.role === "tester" && !canCreate && <p className="text-sm text-muted-foreground">
          New feedback is paused here. To start a new thread, ask the publisher for a current link.
        </p>}
        {data.focusedId && <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
          <span role="status">Keeping this conversation open</span>
          <Link className="inline-flex min-h-11 items-center font-semibold text-brand hover:underline" prefetch={false}
            href={inboxPath(data)}>Back to results</Link>
        </div>}
        {data.threads.length === 0 && <p className="rounded-2xl border border-dashed p-5 text-sm text-muted-foreground">
          {data.inbox === "unread" ? "No unread conversations." : data.inbox === "retests" ? "No pending retests." :
            data.inbox ? "You’re all caught up." : "No threads to show."}
        </p>}
        {data.threads.map((thread, index) => <Thread key={thread.id} data={data} thread={thread} first={index === 0} />)}
        {data.nextCursor && <Link className={buttonVariants({ variant: "outline" })} prefetch={false}
          href={inboxPath({ ...data, before: data.nextCursor })}>
          Older threads<ArrowRight size={16} aria-hidden />
        </Link>}
      </section>}
    </div>
  </div>;
}
