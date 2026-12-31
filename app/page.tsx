import type { Metadata } from "next";
import Link from "next/link";
import { IntentLink } from "@/src/components/layout/intent-link";
import { ArrowRight, ArrowUpRight, ChevronDown, Compass } from "lucide-react";
import { AiConnect } from "@/src/components/brand/ai-connect";
import { BrandIcon } from "@/src/components/brand/brand-icon";
import { BetaDemo } from "@/src/components/brand/beta-demo";
import { BetaProgress } from "@/src/components/brand/beta-progress";
import { PublishingLimits } from "@/src/components/brand/publishing-limits";
import { ThemeToggle } from "@/src/components/theme/theme-toggle";
import { publicShareMetadata } from "@/src/lib/public-share";
import { getSession } from "@/src/lib/session";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { WorkspaceArt } from "@/src/components/brand/workspace-art";
import "./homepage.css";

export function generateMetadata(): Metadata {
  return publicShareMetadata("home");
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
  const store = explore && isStoreImportEnabled();
  const importHref = session ? "/builder/import" : "/sign-in?returnTo=%2Fbuilder%2Fimport";
  const href = session ? "/dashboard" : "/sign-in?returnTo=%2Fbuilder";
  return <div className="home">
    <a className="home-skip" href="#home-content">Skip to content</a>
    <div className="home-content">
      <header className="home-header">
        <Link href="/" className="brand-lockup" aria-label="SeekerHub"><BrandIcon size={72} /><span>SeekerHub</span></Link>
        <nav aria-label="Main navigation">
          <a className="home-anchor" href="#how-it-works">How it works</a>
          <a className="home-anchor" href="#for-testers">For testers</a>
          {explore ? <IntentLink className="home-apps" href="/explore" data-traffic="explore">Explore</IntentLink> :
            <Link className="home-apps" href="/tester">My betas</Link>}
          <ThemeToggle className="justify-center size-10 p-0 [&_span]:hidden" />
          <IntentLink className="home-sign" href={session ? "/dashboard" : "/sign-in"}>{session ? "Dashboard" : "Sign in"} <ArrowUpRight size={16} aria-hidden="true" /></IntentLink>
        </nav>
      </header>
      <main id="home-content">
        <section className="home-hero" aria-labelledby="home-title">
          <div className="home-copy">
            <div className="home-kicker">For Solana Mobile developers</div>
            <h1 id="home-title">Test it before<br />you <em>ship it.</em></h1>
            <p>{store ? "Run a private or public Android beta. Collect feedback from Seeker users before launch and after your app hits the Store." :
              explore ? "Share your APK privately or run a public beta. Get feedback from Seeker and other Android users before launch." :
              "Share your APK privately. Get feedback from Seeker and other Android users and verify fixes before launch."}</p>
            <div className="home-actions">
              <IntentLink className="home-primary" href={href} data-traffic={session ? undefined : "publish"}>{session ? "Open dashboard" : "Start a beta"} <ArrowUpRight aria-hidden="true" /></IntentLink>
              <BetaDemo />
            </div>
            {store && <Link className="home-import" prefetch={false} href={importHref}>
              Already on the dApp Store? <strong>Collect feedback <ArrowUpRight size={16} aria-hidden /></strong>
            </Link>}
            {explore && <IntentLink className="home-explore" href="/explore" data-traffic="explore">
              <Compass size={24} aria-hidden="true" />
              <span><strong>{store ? "Explore betas and Store apps" : "Explore public betas"}</strong>Anyone can browse without an account.</span>
              <ArrowRight size={19} aria-hidden="true" />
            </IntentLink>}
          </div>
          <div className="home-hero-art" aria-hidden="true" />
        </section>
        <div className="home-wrap mt-4"><PublishingLimits /></div>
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
        {store && <section className="home-store home-wrap" aria-labelledby="already-live">
          <WorkspaceArt scene="mail" />
          <div>
            <div className="home-kicker">After launch</div>
            <h2 id="already-live">Keep the conversation going.</h2>
            <p>Connect your publisher wallet and pick your Solana dApp Store app. Share one link, reply privately and ask players to confirm a fix. No APK upload needed.</p>
          </div>
          <Link className="home-primary" href={importHref} prefetch={false}>Import from Store <ArrowUpRight aria-hidden="true" /></Link>
        </section>}
        <BetaProgress />
        <AiConnect />
        <section id="for-testers" className="home-faq home-wrap">
          <div>
            <div className="home-kicker">For testers</div>
            <h2>{explore ? "Ready to test?" : "Invited to test?"}<br />Start here.</h2>
            {explore && <div><IntentLink href="/explore" data-traffic="explore">Explore open betas <ArrowRight size={17} aria-hidden="true" /></IntentLink></div>}
            {store && <div><Link href="/explore?view=store" prefetch={false}>Give Store app feedback <ArrowRight size={17} aria-hidden="true" /></Link></div>}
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
      <nav aria-label="Contact and legal"><Link href="/contact" prefetch={false}>Give SeekerHub feedback</Link><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/abuse">Report abuse</Link></nav>
    </footer>
  </div>;
}
