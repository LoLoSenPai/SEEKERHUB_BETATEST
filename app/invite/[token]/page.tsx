import { cache, type ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronDown, LockKeyhole, UserRound } from "lucide-react";
import { BrandIcon } from "@/src/components/brand/brand-icon";
import { buttonVariants } from "@/src/components/ui/button";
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
const recoveryPath = "/sign-in?intent=tester&returnTo=%2Ftester";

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
          href={signedIn ? "/tester/account" : recoveryPath}
          aria-label={signedIn ? "Account" : "Tester sign in"}
          className="-mr-2 grid size-11 place-items-center rounded-full hover:bg-brand-soft"
        >
          <UserRound className="size-6" aria-hidden="true" />
        </Link>
      </div>
    </header>
  );
}

function InvitationAccess({ access, expiresAt, signedIn, children }: {
  access: string;
  expiresAt: Date | null;
  signedIn: boolean;
  children: ReactNode;
}) {
  return (
    <div className="mt-5 min-w-0 lg:row-span-2 lg:mt-13 lg:border-l lg:border-border lg:pl-9">
      <div className="mb-3 flex items-start gap-2 text-sm leading-5 lg:mb-5">
        <LockKeyhole className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden="true" />
        <div>
          <p className="font-semibold">{access}</p>
          {expiresAt && <p className="text-muted-foreground">Invite expires {expiresAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC</p>}
        </div>
      </div>
      {children}
      <p className="mt-3 text-sm leading-6 text-muted-foreground">
        Already joined? {signedIn ? <Link href="/tester" className={styles.inlineLink}>Open Testing › My betas</Link>
          : <Link href={recoveryPath} className={styles.inlineLink}>Recover tester access</Link>}
      </p>
    </div>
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
            {destination ? "You already have a spot. Open your beta here or return via Testing › My betas."
              : invite ? "No new spots are available. Already joined? Open Testing › My betas with the same tester account."
              : "This link may be invalid, expired or revoked. If you already joined, check Testing › My betas. Otherwise, ask the publisher for a new invitation."}
          </p>
          {!destination && (!session || session.user.isAnonymous) && (
            <p className="mt-2 text-sm leading-6 text-muted-foreground">Use the original guest browser or sign in with the email or wallet you linked.</p>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-4 text-sm">
            {session && <Link href={destination ?? "/tester"} className={buttonVariants()}>
              {destination ? "Open beta access" : "Open tester library"}
            </Link>}
            {(!session || session.user.isAnonymous) && (
              <Link href={recoveryPath} className={session ? styles.inlineLink : buttonVariants()}>Recover tester access</Link>
            )}
          </div>
        </main>
      </>
    );
  }

  const { requirements, media } = preview;
  const { walletRequired, walletRecommended, seekerRequired, seekerRecommended } = requirements;
  const access = seekerRequired ? "Wallet with SGT required"
    : walletRequired ? "Solana wallet required"
    : walletRecommended ? "Wallet required for some builds"
    : invite.release || invite.project.releases.length ? "No wallet needed" : "Project invitation";
  const tester = session && !session.user.isAnonymous ? await getTesterIdentity(session.user.id) : null;
  const currentIdentity = tester ? getTesterIdentityLabel(tester) : null;

  return (
    <>
      <InviteHeader signedIn={Boolean(session)} />
      <main className="workspace-enter mx-auto grid max-w-2xl grid-cols-1 items-start px-4 pb-12 sm:px-8 sm:pt-8 lg:max-w-6xl lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:gap-x-16 lg:pt-14">
        <BetaHero project={invite.project} media={media} version={invite.release?.versionName}
          size={invite.release?.buildAsset ? formatBytes(invite.release.buildAsset.fileSizeBytes) : undefined}
          backHref={session ? "/tester" : "/"} />
        <InvitationAccess
          access={seekerRecommended && !seekerRequired ? `${access} · SGT required for some builds` : access}
          expiresAt={invite.expiresAt}
          signedIn={Boolean(session && !session.user.isAnonymous)}
        >
          <WalletProviders>
            <InviteClaimCard
              token={token}
              projectName={invite.project.name}
              currentIdentity={currentIdentity}
              combinedSeekerCheck={requirements.seekerRequired && (!invite.release || invite.release.status === "PUBLISHED")}
              {...requirements}
            />
          </WalletProviders>
        </InvitationAccess>
        <div className="mt-5 min-w-0">
          <AppScreenshots media={media} />
          <details className={`${styles.disclosure} border-b border-border`}>
            <summary>Invitation details<ChevronDown aria-hidden="true" /></summary>
            <div className="space-y-2">
              {invite.project.description && <p className="whitespace-pre-wrap">{invite.project.description}</p>}
              <p>{invite.release?.versionName ? `Version ${invite.release.versionName}` : "Project invitation"}{!invite.expiresAt && " · No expiry"}</p>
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
