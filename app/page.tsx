import Link from "next/link";
import { ArrowRight, ArrowUpRight, ChevronDown } from "lucide-react";
import { BrandIcon } from "@/src/components/brand/brand-icon";
import { BetaDemo } from "@/src/components/brand/beta-demo";
import { ThemeToggle } from "@/src/components/theme/theme-toggle";
import { getSession } from "@/src/lib/session";
import "./homepage.css";

const faq = [
  ["How do I join a beta?", "Open the publisher’s invite on Android. If guest access is available, you can start without an account. Some betas require a linked wallet or an invitation to a specific group."],
  ["Do I need a Seeker phone?", "No. A publisher can require proof that your linked wallet holds a Seeker Genesis Token (SGT). This checks token ownership, not your phone model."],
  ["How do I install an APK?", "Only install builds from publishers you trust. Download the file on Android and open it from Downloads. Android may ask you to allow installs from this browser."],
  ["Where do I leave feedback?", "Return to My apps in the same browser, open your beta and select Give feedback. Check Feedback for replies. Add recovery to your guest account before switching browsers."],
];

export default async function Home() {
  const session = await getSession();
  const href = session ? "/dashboard" : "/sign-in?returnTo=%2Fbuilder";
  return <div className="home">
    <a className="home-skip" href="#home-content">Skip to content</a>
    <div className="home-content">
      <header className="home-header">
        <Link href="/" className="brand-lockup"><BrandIcon size={72} />SeekerHub</Link>
        <nav aria-label="Main navigation">
          <a className="home-anchor" href="#how-it-works">How it works</a>
          <a className="home-anchor" href="#for-testers">For testers</a>
          <ThemeToggle className="justify-center size-10 p-0 [&_span]:hidden" />
          <Link className="home-sign" href={session ? "/dashboard" : "/sign-in"}>{session ? "Dashboard" : "Sign in"} <ArrowUpRight size={16} aria-hidden="true" /></Link>
        </nav>
      </header>
      <main id="home-content">
        <section className="home-hero" aria-labelledby="home-title">
          <div className="home-copy">
            <div className="home-kicker"><span className="brand-sun" aria-hidden="true" />Private Android betas</div>
            <h1 id="home-title">Test it before<br />you <em>ship it.</em></h1>
            <p>Share your APK with your community. Fix what breaks before you publish on the Solana dApp Store.</p>
            <div className="home-actions">
              <Link className="home-primary" href={href}>{session ? "Open dashboard" : "Start a beta"} <ArrowUpRight aria-hidden="true" /></Link>
              <BetaDemo />
            </div>
          </div>
          <div className="home-hero-art" aria-hidden="true" />
        </section>
        <section id="how-it-works" className="home-workflow home-wrap" aria-label="How it works">
          {[
            ["Upload", "Choose a signed APK. Add a few tasks so testers know exactly what to try."],
            ["Share", "Send an invite link or QR code. Limit places, choose a group or require a Solana wallet or Seeker Genesis Token."],
            ["Improve", "Review issues by version. Reply to testers and ask them to try your fix."],
          ].map(([label, text], index) => <article key={label}>
            <span className="home-index">0{index+1}</span><div><h2>{label}</h2><p>{text}</p></div>
          </article>)}
        </section>
        <section id="for-testers" className="home-faq home-wrap">
          <div>
            <div className="home-kicker">For testers</div>
            <h2>Invited to test?<br />Start here.</h2>
            <Link href="/tester">Open my apps <ArrowRight size={17} aria-hidden="true" /></Link>
          </div>
          <div>{faq.map(([question, answer]) => <details key={question}>
            <summary>{question} <ChevronDown size={18} aria-hidden="true" /></summary><p>{answer}</p>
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
