import Link from "next/link";
import { ArrowUpRight, Download, Eye, MousePointerClick, Terminal, Zap } from "lucide-react";
import styles from "./ai-connect.module.css";

export function AiConnect() {
  return (
    <section className={`home-wrap ${styles.section}`} aria-labelledby="ai-heading">
      <div className={styles.intro}>
        <div className="home-kicker">SeekerHub MCP</div>
        <h2 id="ai-heading">From feedback to release. <span>Fully automated.</span></h2>
        <p>Your AI assistant uses your local tools to fix bugs, run tests and build the APK.
          SeekerHub MCP delivers feedback and handles actions only for apps you authorize.</p>
        <figure className={styles.prompt}>
          <figcaption><Terminal size={18} aria-hidden="true" /> Example prompt</figcaption>
          <blockquote>&ldquo;Check the Aster Trails reports about the compass freezing after opening
            the map. Fix it locally, run the tests and, if they pass, upload a new APK as a draft.&rdquo;</blockquote>
        </figure>
      </div>
      <div className={styles.access}>
        <h3>Choose when to step in</h3>
        <p>All three modes can read app details, builds, analytics, tester feedback and screenshots.</p>
        <dl>
          <div>
            <dt><Eye size={20} aria-hidden="true" /> Read Only</dt>
            <dd>Analyze reports and draft replies. Nothing is uploaded or changed on SeekerHub.</dd>
          </div>
          <div>
            <dt><MousePointerClick size={20} aria-hidden="true" /> Ask Before Acting</dt>
            <dd>You confirm every upload and action in your browser before it happens.</dd>
          </div>
          <div>
            <dt><Zap size={20} aria-hidden="true" /> Full Access</dt>
            <dd>Run requested actions, including uploads and publishing, without builder confirmation.
              Explore moderation still applies.</dd>
          </div>
        </dl>
      </div>
      <div className={styles.actions}>
        <Link className="home-primary" href="/builder/ai" prefetch={false}>
          Connect your AI <ArrowUpRight aria-hidden="true" />
        </Link>
        <a href="/skills/seekerhub/SKILL.md" download="SKILL.md">
          <Download size={17} aria-hidden="true" /> Download skill
        </a>
      </div>
    </section>
  );
}
