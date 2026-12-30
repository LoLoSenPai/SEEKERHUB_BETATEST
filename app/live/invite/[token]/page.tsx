import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { BrandIcon } from "@/src/components/brand/brand-icon";
import { ThemeToggle } from "@/src/components/theme/theme-toggle";
import { buttonVariants } from "@/src/components/ui/button";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { isStoreInviteToken, previewStoreInvite } from "@/src/features/store-feedback/invitations";
import { auth } from "@/src/lib/auth";
import { getTesterIdentityLabel } from "@/src/lib/tester-identity";
import { AcceptInvitation } from "./accept-invitation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Private feedback invitation | SeekerHub",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!isStoreImportEnabled() || !isStoreInviteToken(token)) notFound();
  const session = await auth.api.getSession({ headers: await headers(), query: { disableRefresh: true } });
  const user = session && !session.user.isAnonymous ? session.user : null;
  const app = user && session ? await previewStoreInvite(session.session.id, token) : null;
  const signIn = "/sign-in?returnTo=" + encodeURIComponent("/live/invite/" + token);

  return <>
    <header className="mx-auto flex max-w-3xl items-center justify-between border-b border-border px-4 py-4 sm:px-6">
      <Link href="/" prefetch={false} className="brand-lockup"><BrandIcon size={34} />SeekerHub</Link>
      <ThemeToggle className="w-10 justify-center px-0 [&_span]:hidden" />
    </header>
    <main className="mx-auto w-full max-w-lg px-4 py-8 sm:py-16">
      <section className="space-y-5 rounded-3xl border border-border bg-card p-5 shadow-sm sm:p-8">
        <p className="flex items-center gap-2 text-sm font-semibold text-brand">
          <LockKeyhole size={18} aria-hidden /> Private Store feedback
        </p>
        {user && !app ? <>
          <h1 className="text-3xl font-bold tracking-tight">Invitation unavailable</h1>
          <p>Check that you’re using the right account or ask the publisher for a new link.</p>
        </> : <>
          <h1 className="text-3xl font-bold tracking-tight [overflow-wrap:anywhere]">
            {app ? <>Feedback for <bdi>{app.name}</bdi></> : "You’re invited to give feedback"}
          </h1>
          {app && app.packageName !== app.name && <p className="break-all font-mono text-xs text-muted-foreground">{app.packageName}</p>}
          <p className="text-sm leading-6 text-muted-foreground">
            Share feedback privately with the publisher about the Store version.
            This invitation does not include beta access or an APK download.
          </p>
          <div className="space-y-1 rounded-xl bg-muted p-4 text-sm leading-6">
            <p className="font-semibold">One link, one account</p>
            <p>Accept within 7 days of issue. Once accepted, you can return with the same account after the link expires.</p>
          </div>
          {user ? <>
            <p className="text-sm text-muted-foreground">Signed in as{" "}
              <bdi className="font-semibold text-foreground [overflow-wrap:anywhere]">{getTesterIdentityLabel(user)}</bdi>
            </p>
            <AcceptInvitation token={token} accepted={app?.accepted} />
          </> : <a className={buttonVariants({ size: "lg", className: "w-full" })} href={signIn} rel="noreferrer">
            Sign in to continue
          </a>}
        </>}
      </section>
    </main>
  </>;
}
