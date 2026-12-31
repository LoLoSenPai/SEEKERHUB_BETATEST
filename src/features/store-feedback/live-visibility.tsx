"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Globe, Link2, LockKeyhole, MessageSquare } from "lucide-react";
import { Button, buttonVariants } from "@/src/components/ui/button";
import { getClientEnv } from "@/src/lib/env";
import { storeRequest } from "./client";
import { gameLink } from "./game-links";
import { CopyText, GameLinksPanel } from "./game-links-panel";
import { StoreInvitations } from "./store-invitations";
import type { StoreSummary } from "./summaries";
import { storeVisibility, type StoreVisibility } from "./visibility";
import { availableVisibilities, VisibilityConfirmation, visibilityOptions } from "./visibility-options";

type Change = { action: "visibility"; visibility: StoreVisibility } | { action: "rotate" }
  | { action: "invite"; label: string } | { action: "revokeInvite"; inviteId: string };

function shareOrigin(appUrl: string) {
  if (!URL.canParse(appUrl)) return null;
  const { protocol, hostname, username, password, origin } = new URL(appUrl);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  if (username || password || !/^[a-z0-9.:[\]-]+$/i.test(hostname)) return null;
  return protocol === "https:" || (local && protocol === "http:") ? origin : null;
}

function CopyStoreLink({ url, permanent }: { url: string; permanent: boolean }) {
  return <div className="flex min-w-0 max-w-full flex-wrap gap-2 [&>button]:bg-brand [&>button]:text-background">
    <CopyText key={url} value={url} label={permanent ? "Copy permanent link" : "Copy feedback link"} />
  </div>;
}

export function CopyPermanentLink({ liveId }: { liveId: string }) {
  const page = gameLink(getClientEnv().NEXT_PUBLIC_APP_URL, liveId);
  if (!page || page.local) return null;
  return <CopyStoreLink url={page.url} permanent />;
}

export function LiveVisibility({ link, allowPublic }: { link: StoreSummary; allowPublic: boolean }) {
  const { projectId, revision, liveId, unlistedId } = link;
  const visibility = storeVisibility(link);
  const appUrl = getClientEnv().NEXT_PUBLIC_APP_URL;
  const origin = shareOrigin(appUrl);
  const page = visibility === "PUBLIC" ? gameLink(appUrl, liveId) : null;
  const path = "/live/" + encodeURIComponent(visibility === "UNLISTED" && unlistedId ? unlistedId : liveId);
  const url = origin && (page || visibility === "UNLISTED") ? origin + path : null;
  const [confirm, setConfirm] = useState<StoreVisibility | "rotate">();
  const [inviteToken, setInviteToken] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const options = availableVisibilities(allowPublic).filter(mode => mode !== visibility);
  const action = confirm === "PUBLIC" && !allowPublic ? undefined : confirm;
  const locked = pending || !!inviteToken;

  function update(change: Change) {
    start(async () => {
      setError("");
      try {
        const input = { ...change, projectId, revision };
        if (change.action === "invite") {
          if (!origin) return;
          const { token } = await storeRequest<{ token: string }>(input);
          if (!token) throw new Error("No invitation link received. Check the invitation list before trying again.");
          // Invitations keep the Store revision, so refresh merges the list without remounting this state.
          setInviteToken(token);
        } else {
          await storeRequest(input);
        }
        setConfirm(undefined);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Could not update the feedback page. Refresh to check.");
      }
      router.refresh();
    });
  }
  const Icon = visibility === "PUBLIC" ? Globe : visibility === "UNLISTED" ? Link2 : LockKeyhole;
  return <div aria-busy={pending} className="min-w-0 space-y-3 text-sm">
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-brand/40 bg-card p-3 sm:p-4">
      <div className="min-w-0 flex-[1_1_16rem]">
        <h3 className="flex items-center gap-2 text-base font-bold">
          <Icon size={17} aria-hidden className="shrink-0 text-brand" />
          {visibility === "PUBLIC" ? "Public feedback page" : visibilityOptions[visibility].label + " feedback page"}
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">{visibilityOptions[visibility].details}</p>
        {url && <a className="mt-2 block break-all select-all font-mono text-xs leading-5 text-brand hover:underline" href={url}>{url}</a>}
        {page?.local && <p className="text-xs font-semibold text-brand">Local preview only. Set a public HTTPS address before shipping.</p>}
        {visibility !== "PRIVATE" && !url && <p role="alert" className="text-danger">A valid public HTTPS address is required to share this page.</p>}
      </div>
      {!action && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        {url && <CopyStoreLink url={url} permanent={!!page} />}
        <Link href={path} prefetch={false} className={buttonVariants({ variant: url ? "outline" : "primary", size: "sm" })}>
          <MessageSquare size={15} aria-hidden />Open conversations
        </Link>
      </div>}
    </div>
    {action ? <VisibilityConfirmation current={visibility} target={action} pending={pending}
      onCancel={() => { setConfirm(undefined); setError(""); }}
      onConfirm={() => update(action === "rotate" ? { action: "rotate" } : { action: "visibility", visibility: action })} /> :
    <div role="group" aria-label="Visibility" className="flex flex-wrap items-center gap-x-1">
      <span className="mr-1 font-bold max-sm:basis-full">Visibility</span>
      {options.map(mode => <Button key={mode} type="button" size="sm" variant="ghost" className="px-2 text-brand" disabled={locked} onClick={() => setConfirm(mode)}>
        Make {mode.toLowerCase()}
      </Button>)}
      {visibility === "UNLISTED" && <Button type="button" size="sm" variant="ghost" className="px-2 text-brand" disabled={pending} onClick={() => setConfirm("rotate")}>
        Rotate link
      </Button>}
      <details className="group min-w-0 text-xs open:basis-full sm:ml-auto">
        <summary className="flex min-h-10 w-fit cursor-pointer items-center gap-1 font-semibold text-muted-foreground hover:text-brand focus-visible:outline-brand">
          Private conversations. No beta access. <ChevronDown size={14} aria-hidden className="group-open:rotate-180" />
        </summary>
        <p className="leading-5 text-muted-foreground">
          Existing conversations stay available and private. Each tester sees only their own conversation.
          Your authorized AI assistants can access Store feedback. This page never grants access to a beta APK.
        </p>
      </details>
    </div>}
    {error && <p role="alert" className="text-danger">{error}</p>}
    {visibility === "PRIVATE" && link.status === "ACTIVE" && !action &&
      <StoreInvitations invites={link.invites} origin={origin} disabled={pending} token={inviteToken}
        onCreate={label => update({ action: "invite", label })}
        onRevoke={inviteId => update({ action: "revokeInvite", inviteId })}
        onDismiss={() => setInviteToken("")} />}
    {page && <div hidden={!!action}><GameLinksPanel url={page.url} /></div>}
  </div>;
}
