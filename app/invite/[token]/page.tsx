import { cache } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronDown, UserRound } from "lucide-react";
import { BrandIcon } from "@/src/components/brand/brand-icon";
import { InviteClaimCard } from "@/src/features/invites/invite-claim-card";
import { inviteMetadata } from "@/src/features/invites/invite-metadata";
import { getInvitePreview, getTesterIdentity } from "@/src/features/projects/queries";
import { WalletProviders } from "@/src/features/wallet/wallet-providers";
import { getInviteWalletRequirements } from "@/src/features/wallet/invite-wallet-requirements";
import { getSession } from "@/src/lib/session";
import { getTesterIdentityLabel } from "@/src/lib/tester-identity";
import { BetaHero } from "@/src/features/tester/beta-hero";
import styles from "@/src/features/tester/beta.module.css";
import { getProjectMedia } from "@/src/features/project-media/queries";
import { AppScreenshots } from "@/src/features/project-media/app-media";
import { formatBytes } from "@/src/lib/utils";

type Props = { params: Promise<{ token: string }> };

// Share the session-aware lookup with metadata only within this render.
const loadInvitation = cache(async (token: string) => {
  const session = await getSession();
  const invite = await getInvitePreview(token, session?.user.id);
  if (!invite || invite.isFull) return { session, invite, preview: null };
  const requirements = getInviteWalletRequirements(invite.release
    ? [invite.release.accessPolicy]
    : invite.project.releases.map((release) => release.accessPolicy));
  const media = await getProjectMedia(invite.project.id);
  return { session, invite, preview: { requirements, media } };
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { invite, preview } = await loadInvitation((await params).token);
  if (!invite || invite.isFull || !preview) {
    return {
      title: "Beta invitation | SeekerHub",
      description: "Open SeekerHub to check your beta access.",
      robots: { index: false, follow: false },
    };
  }
  return inviteMetadata(invite, preview.requirements, preview.media);
}

function InviteHeader({ signedIn }: { signedIn: boolean }) {
  return (
    <header className="border-b border-border">
      <div className="mx-auto flex min-h-14 max-w-6xl items-center justify-between gap-3 px-5 sm:min-h-18 sm:px-8">
        <Link href="/" className="brand-lockup"><BrandIcon size={40} />SeekerHub</Link>
        <Link
          href={signedIn ? "/tester/account" : "/sign-in?intent=tester&returnTo=%2Ftester"}
          aria-label={signedIn ? "Account" : "Tester sign in"}
          className="-mr-2 grid size-11 place-items-center rounded-full hover:bg-brand-soft"
        >
          <UserRound className="size-6" aria-hidden="true" />
        </Link>
      </div>
    </header>
  );
}

export default async function InvitePage({ params }: Props) {
  const { token } = await params;
  const { session, invite, preview } = await loadInvitation(token);

  if (!invite || invite.isFull || !preview) {
    const destination = invite?.destination;
    return (
      <>
        <InviteHeader signedIn={Boolean(session)} />
        <main className="mx-auto max-w-lg px-5 py-16 sm:py-28">
          <h1 className={`${styles.display} text-4xl`}>{destination ? "Welcome back" : invite ? "This invitation is full" : "This invitation is unavailable"}</h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            {destination ? "You already have a tester place. Open your beta without claiming another one."
              : invite ? "No new tester places are available. If you already have access, use the same tester account to open your library."
              : "The link may be invalid, expired or revoked. Ask the builder for a new invitation, or recover existing access."}
          </p>
          <div className="mt-5 flex flex-wrap gap-4 text-sm font-semibold">
            {session && <Link href={destination ?? "/tester"} className="hover:underline">
              {destination ? "Open beta access" : "Open tester library"}
            </Link>}
            {(!session || session.user.isAnonymous) && (
              <Link href="/sign-in?intent=tester&returnTo=%2Ftester" className="text-brand underline">Recover tester access</Link>
            )}
          </div>
        </main>
      </>
    );
  }

  const { requirements, media } = preview;
  const tester = session && !session.user.isAnonymous ? await getTesterIdentity(session.user.id) : null;
  const currentIdentity = tester ? getTesterIdentityLabel(tester) : null;

  return (
    <>
      <InviteHeader signedIn={Boolean(session)} />
      <main className="workspace-enter mx-auto grid max-w-2xl grid-cols-1 items-start px-4 pb-12 sm:px-8 sm:pt-8 lg:max-w-6xl lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:gap-x-16 lg:pt-14">
        <BetaHero project={invite.project} media={media} version={invite.release?.versionName}
          size={invite.release?.buildAsset ? formatBytes(invite.release.buildAsset.fileSizeBytes) : undefined}
          backHref={session ? "/tester" : "/"} />
        <div className="mt-4 min-w-0 lg:row-span-2 lg:mt-0">
          <WalletProviders>
            <InviteClaimCard
              token={token}
              projectName={invite.project.name}
              currentIdentity={currentIdentity}
              combinedSeekerCheck={requirements.seekerRequired && (!invite.release || invite.release.status === "PUBLISHED")}
              {...requirements}
            />
          </WalletProviders>
        </div>
        <div className="mt-5 min-w-0">
          <AppScreenshots media={media} />
          <details className={`${styles.disclosure} border-b border-border`}>
            <summary>Invitation details<ChevronDown aria-hidden="true" /></summary>
            <div className="space-y-2">
              {invite.project.description && <p className="whitespace-pre-wrap">{invite.project.description}</p>}
              <p>{invite.release?.versionName ? `Version ${invite.release.versionName}` : "Project invitation"} · {invite.expiresAt ? `Expires ${invite.expiresAt.toLocaleString()}` : "No expiry"}</p>
            </div>
          </details>
          <p className="mt-4 text-sm leading-6 text-muted-foreground">
            Only install APKs from publishers you trust.{" "}
            <a href="/abuse" referrerPolicy="no-referrer" className="font-semibold underline">Report an unsafe app</a>
          </p>
        </div>
      </main>
    </>
  );
}
