import type { Metadata } from "next";
import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, CalendarClock, CircleCheck, Download, ShieldAlert, Smartphone, Users, Wallet } from "lucide-react";
import { buttonVariants } from "@/src/components/ui/button";
import { IntentLink } from "@/src/components/layout/intent-link";
import { BetaFrame } from "@/src/features/betas/beta-frame";
import { audiences, categories } from "@/src/features/betas/catalog";
import { JoinButton } from "@/src/features/betas/join-button";
import { ReportBeta } from "@/src/features/betas/report-form";
import { getBetaDetail } from "@/src/features/betas/queries";
import { AppBanner, AppIcon, AppScreenshots } from "@/src/features/project-media/app-media";
import { WalletLinkCard } from "@/src/features/wallet/wallet-link-card";
import { WalletProviders } from "@/src/features/wallet/wallet-providers";
import { getClientEnv } from "@/src/lib/env";
import { getSession } from "@/src/lib/session";
import styles from "@/src/features/betas/detail.module.css";

type Props = { params: Promise<{ id: string }> };
const getPage = cache(async (id: string) => {
  const session = await getSession();
  const beta = await getBetaDetail(id, session?.user.id);
  return { session, beta };
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { beta } = await getPage((await params).id);
  if (!beta || beta.mode !== "PUBLIC") {
    return { title: "Android beta | SeekerHub", robots: { index: false, follow: false }, referrer: "same-origin" };
  }
  const title = beta.name + " " + beta.version + " · Android beta";
  const url = new URL("/beta/" + beta.id, getClientEnv().NEXT_PUBLIC_APP_URL);
  const description = ("By " + beta.publisherName + " · " + audiences[beta.audience] + " · " + beta.testingFocus).slice(0, 200);
  const image = beta.media.find(item => item.kind === "BANNER") ?? beta.media.find(item => item.kind === "ICON");
  const images = image ? [new URL("/api/betas/" + beta.id + "/image", url)] : undefined;
  return { title, description, referrer: "same-origin",
    openGraph: { type: "website", siteName: "SeekerHub", url, title, description, images },
    twitter: { title, description, card: image?.kind === "BANNER" ? "summary_large_image" : "summary", images } };
}

export default async function BetaPage({ params }: Props) {
  const { session, beta } = await getPage((await params).id);
  if (!beta) notFound();
  const path = "/beta/" + beta.id;
  const hasBanner = beta.media.some(m => m.kind === "BANNER");
  const signInPath = "/sign-in?intent=tester&returnTo=" + encodeURIComponent(path);
  return <BetaFrame session={session} wallets={beta.linkedWallets} path={path}>
    <IntentLink href="/explore" className={styles.back}><ArrowLeft size={17} aria-hidden="true" />Explore betas</IntentLink>
    <div className={styles.layout}>
      <section className={styles.presentation} aria-labelledby="app-name">
        <div className={styles.identity}>
          <AppIcon media={beta.media} name={beta.name} className={styles.icon} />
          <div>
            <div className={styles.category}>{categories[beta.category]} · {beta.mode === "PUBLIC" ? "Public beta" : "Unlisted beta"}</div>
            <h1 id="app-name">{beta.name}</h1>
            <p>by <strong>{beta.publisherName}</strong></p>
          </div>
        </div>
        {hasBanner && <AppBanner media={beta.media} className={styles.banner} />}
      </section>
      <section className={styles.join} aria-label="Beta access">
        <h2>{beta.revoked || (!beta.joined && beta.seats !== "open") ? "Beta access" : beta.joined ? "You’re in" : "Test this build"}</h2>
        <div className={styles.facts}>
          <span><Download aria-hidden="true" />APK · v{beta.version} · {beta.size}</span>
          <span>{beta.audience === "ANDROID" ? <Smartphone aria-hidden="true" /> : <Wallet aria-hidden="true" />}{beta.audience === "WALLET" ? "Solana wallet required" : audiences[beta.audience]}</span>
          {beta.seats === "open" && beta.remaining !== null && !beta.joined &&
            <span><Users aria-hidden="true" />{beta.remaining} {beta.remaining === 1 ? "spot" : "spots"} left</span>}
          {!beta.joined && beta.closesAt && beta.seats === "open" &&
            <span><CalendarClock aria-hidden="true" />Closes {new Date(beta.closesAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })} (UTC)</span>}
        </div>
        {beta.audience === "SGT" && (
          <details className={styles.sgt}>
            <summary>What is an SGT?</summary>
            <p>A Seeker Genesis Token (SGT) is a token linked to a Solana Seeker. Verification checks that your wallet holds it, not which device you’re using. The result is valid for 24 hours.</p>
          </details>
        )}
        {beta.revoked ? <p role="status">Your access to this app has been revoked.</p> :
          beta.joined ? <>
            <Link href={"/tester/releases/" + beta.releaseId} className={buttonVariants({ className: "min-h-13 text-base" })}>Open beta <ArrowRight aria-hidden="true" /></Link>
            <p><CircleCheck size={16} aria-hidden="true" /> Return via <Link href="/tester">Testing › My betas</Link> to request the APK or give feedback.</p>
          </> : beta.seats !== "open" ? <>
            <p role="status">{beta.seats === "closed" ? "Registration has closed." : "All spots are taken."} Existing testers can still open this build.</p>
            <Link className={styles.recover} href={session ? "/tester" : signInPath}>{session ? "Testing › My betas" : "Already joined? Sign in"}</Link>
          </> : !beta.requirementMet ? <>
            <WalletProviders>
              <WalletLinkCard compact linkedWallets={beta.linkedWallets} requiredSeeker={beta.audience === "SGT"}
                showSeeker={beta.audience === "SGT"} sgtContext={beta.audience === "SGT" ? { releaseId: beta.releaseId } : undefined} />
            </WalletProviders>
            <p>Checking your wallet doesn’t reserve a spot. Select Join beta after verification.</p>
          </> : <>
            <p>Join to reserve a spot, then request the APK.</p>
            <JoinButton id={beta.id} hasSession={Boolean(session)} />
            {session && !session.user.isAnonymous ? <p>After joining, return via <Link href="/tester">Testing › My betas</Link> to give feedback.</p> :
              <p>Join as a guest in this browser. Already joined? <Link href={signInPath}>Sign in</Link> with your linked email or wallet.</p>}
          </>}
      </section>
      <section className={styles.about} aria-label="App details">
        <div className={styles.focus}>
          <h2>What to test</h2>
          <p>{beta.testingFocus}</p>
        </div>
        {beta.description && <><h2>About this app</h2><p>{beta.description}</p></>}
        <AppScreenshots media={beta.media} loading="visible" />
        <p className={styles.android}>{beta.packageName}{beta.minSdk && " · Android SDK " + beta.minSdk + "+"}</p>
        <div className={styles.warning}>
          <ShieldAlert aria-hidden="true" size={19} />
          <div className="min-w-0"><strong>Only install APKs from publishers you trust.</strong>
            <p>This is a test build, not a store release. SeekerHub does not guarantee app safety.</p>
            <ReportBeta id={beta.id} />
          </div>
        </div>
      </section>
    </div>
  </BetaFrame>;
}
