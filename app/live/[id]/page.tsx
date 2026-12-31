import type { Metadata } from "next";
import { createHash } from "node:crypto";
import { Suspense } from "react";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BrandIcon } from "@/src/components/brand/brand-icon";
import { ThemeToggle } from "@/src/components/theme/theme-toggle";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { distributionUrl } from "@/src/features/store-feedback/dapport";
import { getLivePage } from "@/src/features/store-feedback/live";
import { feedbackPath, gameEntry } from "@/src/features/store-feedback/game-links";
import { LiveView } from "@/src/features/store-feedback/live-view";
import { RefreshLive } from "@/src/features/store-feedback/live-refresh";
import { AppError } from "@/src/lib/errors";
import { getSession } from "@/src/lib/session";

export const dynamic = "force-dynamic";
export const maxDuration = 75;
export const metadata: Metadata = {
  title: "Store feedback | SeekerHub", robots: { index: false, follow: false }, referrer: "same-origin",
};

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function DapportLink(app: { appMint: string; packageName: string }) {
  const url = await distributionUrl(app);
  return url && <a className="flex min-h-11 w-fit items-center gap-1 text-sm font-semibold text-brand hover:underline"
    href={url} target="_blank" rel="noopener noreferrer">Get it on Dapport <ArrowUpRight size={16} aria-hidden /></a>;
}

export default async function Live({ params, searchParams }: Props) {
  if (!isStoreImportEnabled()) notFound();
  const [{ id }, query, session] = await Promise.all([params, searchParams, getSession()]);
  const { before, thread } = query;
  if (Array.isArray(before) || Array.isArray(thread)) notFound();
  const entry = gameEntry(query);
  const inbox = query.inbox === "unread" || query.inbox === "needsReply" || query.inbox === "retests" ? query.inbox : undefined;
  const data = await getLivePage(id, session?.session.id ?? null, before, entry, inbox, thread).catch(error => {
    if (error instanceof AppError && error.status === 404) notFound();
    if (error instanceof AppError && error.code === "LIVE_STALE") return null;
    throw error;
  });
  // Reset drafts and local read receipts on account changes, even for the same role.
  const viewerKey = session ? createHash("sha256").update(id + ":" + session.user.id).digest("hex") : "visitor";
  return <>
    <header className="mx-auto flex max-w-3xl items-center justify-between border-b border-border px-4 py-2 sm:px-6 sm:py-3">
      <Link href="/" className="brand-lockup"><BrandIcon size={34} />SeekerHub</Link>
      {data?.isPublic && openBetasEnabled() && <Link prefetch={false} href="/explore?view=store"
        className="ml-auto mr-3 inline-flex min-h-11 items-center text-sm font-bold text-brand hover:underline">Explore</Link>}
      <ThemeToggle className="w-10 justify-center px-0 [&_span]:hidden" />
    </header>
    <main>
      {data ? <LiveView key={viewerKey} data={data}>
        {data.publicMint && <Suspense fallback={null}>
          <DapportLink appMint={data.publicMint} packageName={data.packageName} />
        </Suspense>}
      </LiveView> : <RefreshLive id={id} retryPath={feedbackPath(id, entry)} />}
    </main>
  </>;
}
