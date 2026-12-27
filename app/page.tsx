import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, ChevronDown, Compass } from "lucide-react";
import { BrandIcon } from "@/src/components/brand/brand-icon";
import { BetaDemo } from "@/src/components/brand/beta-demo";
import { BetaProgress } from "@/src/components/brand/beta-progress";
import { ThemeToggle } from "@/src/components/theme/theme-toggle";
import { BRAND_NAME } from "@/src/lib/brand";
import { getClientEnv } from "@/src/lib/env";
import { getSession } from "@/src/lib/session";
import { openBetasEnabled } from "@/src/features/betas/policy";
import "./homepage.css";

export function generateMetadata(): Metadata {
  const url = new URL("/", getClientEnv().NEXT_PUBLIC_APP_URL);
  const title = "SeekerHub | Android betas for Solana developers";
  const description = "Share your APK with testers, track bugs by build and confirm fixes before you publish on the Solana dApp Store.";
  const image = {
    url: new URL("/images/seekerhub-home.jpg", url).href,
    alt: "SeekerHub: Test it before you ship it. The mascot carries an APK on a paper plane.",
    width: 1200, height: 630, type: "image/jpeg",
  };
  return {
    title, description,
    openGraph: { type: "website", siteName: BRAND_NAME, url: url.href, title, description, images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

const faq = [
  ["How do I join a beta?", "Open the publisher’s invite on Android. If guest access is available, you can start without an account. Some betas require a linked wallet or an invitation to a specific group."],
  ["Do I need a Seeker phone?", "No. A publisher can require proof that your linked wallet holds a Seeker Genesis Token (SGT). This checks token ownership, not your phone model."],
  ["How do I install an APK?", "Only install builds from publishers you trust. Download the file on Android and open it from Downloads. Android may ask you to allow installs from this browser."],
  ["Where do I leave feedback?", "Return to My betas in the same browser, open your build and select Give feedback. Check Feedback for replies and retest requests. Add a recovery email or wallet before switching browsers."],
];

export default async function Home() {
  const session = await getSession();
  const explore = openBetasEnabled();
  const href = session ? "/dashboard" : "/sign-in?returnTo=%2Fbuilder";
  return <div className="home">
    <a className="home-skip" href="#home-content">Skip to content</a>
    <div className="home-content">
      <header className="home-header">
        <Link href="/" className="brand-lockup" aria-label="SeekerHub"><BrandIcon size={72} /><span>SeekerHub</span></Link>
        <nav aria-label="Main navigation">
          <a className="home-anchor" href="#how-it-works">How it works</a>
          <a className="home-anchor" href="#for-testers">For testers</a>
          {explore ? <Link className="home-apps" href="/explore" prefetch={false}>Explore</Link> :
            <Link className="home-apps" href="/tester">My betas</Link>}
          <ThemeToggle className="justify-center size-10 p-0 [&_span]:hidden" />
          <Link className="home-sign" href={session ? "/dashboard" : "/sign-in"}>{session ? "Dashboard" : "Sign in"} <ArrowUpRight size={16} aria-hidden="true" /></Link>
        </nav>
      </header>
      <main id="home-content">
        <section className="home-hero" aria-labelledby="home-title">
          <div className="home-copy">
            <div className="home-kicker">For Solana developers</div>
            <h1 id="home-title">Test it before<br />you <em>ship it.</em></h1>
            <p>{explore ? "Share your Android APK privately or run a public beta. Verify fixes before you publish on the Solana dApp Store." :
              "Run a private Android beta. Share your APK and verify fixes before you publish on the Solana dApp Store."}</p>
            <div className="home-actions">
              <Link className="home-primary" href={href}>{session ? "Open dashboard" : "Start a beta"} <ArrowUpRight aria-hidden="true" /></Link>
              <BetaDemo />
            </div>
            {explore && <Link className="home-explore" href="/explore" prefetch={false}>
              <Compass size={24} aria-hidden="true" />
              <span><strong>Explore public betas</strong>Anyone can browse without an account.</span>
              <ArrowRight size={19} aria-hidden="true" />
            </Link>}
          </div>
          <div className="home-hero-art" aria-hidden="true" />
        </section>
        <section id="how-it-works" className="home-workflow home-wrap" aria-label="How it works">
          {[
            ["Upload", "Add your signed APK and a short checklist of what to try on this build."],
            ["Share", explore ? "Invite a group, share an unlisted link or submit your beta to Explore. You decide who can join." :
              "Send a link or QR code. Invite guests or require a Solana wallet or Seeker Genesis Token."],
            ["Improve", "Review bugs by version. Pick the next build and ask testers to confirm your fixes."],
          ].map(([label, text], index) => <article key={label}>
            <span className="home-index">0{index+1}</span><div><h2>{label}</h2><p>{text}</p></div>
          </article>)}
        </section>
        <BetaProgress />
        <section id="for-testers" className="home-faq home-wrap">
          <div>
            <div className="home-kicker">For testers</div>
            <h2>{explore ? "Ready to test?" : "Invited to test?"}<br />Start here.</h2>
            {explore && <div><Link href="/explore" prefetch={false}>Explore open betas <ArrowRight size={17} aria-hidden="true" /></Link></div>}
            <Link href="/tester">Open my betas <ArrowRight size={17} aria-hidden="true" /></Link>
          </div>
          <div>{faq.map(([question, answer]) => <details key={question}>
            <summary>{question} <ChevronDown size={18} aria-hidden="true" /></summary><p>{explore && question === "How do I join a beta?" ?
              "Find a build in Explore or use a link from a publisher. Read what to test, then choose Join beta. Some builds require a wallet or SGT. Viewing a listing doesn’t take a spot." : answer}</p>
          </details>)}</div>
        </section>
      </main>
    </div>
    <footer className="home-footer home-wrap">
      <Link href="/" className="brand-lockup"><BrandIcon size={72} />SeekerHub</Link>
      <nav aria-label="Legal"><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/abuse">Report abuse</Link></nav>
    </footer>
  </div>;
}
