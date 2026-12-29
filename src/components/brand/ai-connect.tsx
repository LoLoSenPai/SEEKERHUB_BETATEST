import Link from "next/link";
import { ArrowUpRight, Download, Terminal } from "lucide-react";
import styles from "./ai-connect.module.css";

export function AiConnect() {
  return (
    <section className={`home-wrap ${styles.section}`} aria-labelledby="ai-heading">
      <div>
        <div className="home-kicker">SeekerHub MCP</div>
        <h2 id="ai-heading">Build with AI.<br /> <span>Test with humans.</span></h2>
      </div>
      <div>
        <blockquote className={styles.prompt} aria-label="Example prompt">
          <Terminal size={20} aria-hidden="true" />
          <span>&ldquo;Group the Aster Trails bug reports by version and draft a checklist for testers.&rdquo;</span>
        </blockquote>
        <p>Connect Codex or another MCP assistant with a scoped token you can revoke.
          Your model analyzes the feedback, not SeekerHub. You approve each build before it goes live.</p>
        <div className={styles.actions}>
          <Link className="home-primary" href="/builder/ai" prefetch={false}>
            Connect your AI <ArrowUpRight aria-hidden="true" />
          </Link>
          <a href="/skills/seekerhub/SKILL.md" download="SKILL.md">
            <Download size={17} aria-hidden="true" /> Download skill
          </a>
        </div>
      </div>
    </section>
  );
}
