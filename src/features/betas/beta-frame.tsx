import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { BrandIcon } from "@/src/components/brand/brand-icon";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { ThemeToggle } from "@/src/components/theme/theme-toggle";
import type { getSession } from "@/src/lib/session";
import { getTesterIdentityLabel } from "@/src/lib/tester-identity";
import styles from "./explore.module.css";

export function BetaFrame({ session, wallets, path, children }: {
  session: Awaited<ReturnType<typeof getSession>>;
  wallets: { address: string; isPrimary: boolean }[];
  path: string;
  children: ReactNode;
}) {
  if (session) {
    const { user } = session;
    return <DashboardFrame kind="tester" currentPath={path.split("?")[0]} title="Explore" subtitle="" compactHeader
      isGuest={Boolean(user.isAnonymous)} identityLabel={getTesterIdentityLabel({ ...user, wallets })}
      identityWalletAddress={(wallets.find(wallet => wallet.isPrimary) ?? wallets[0])?.address}>
      <div className={styles.shell}>{children}</div>
    </DashboardFrame>;
  }
  return <div className={styles.publicPage}>
    <a className="sr-only focus:not-sr-only" href="#beta-content">Skip to content</a>
    <header className={styles.header}>
      <Link href="/" className="brand-lockup"><BrandIcon size={48} />SeekerHub</Link>
      <nav aria-label="Main">
        <Link href="/sign-in?returnTo=%2Fbuilder" data-traffic="publish" className={styles.publish}>Publish an app</Link>
        <ThemeToggle className="w-10 justify-center px-0 [&_span]:hidden" />
        <Link className={styles.signIn} href={"/sign-in?intent=tester&returnTo=" + encodeURIComponent(path)}>Sign in <ArrowUpRight size={17} aria-hidden="true" /></Link>
      </nav>
    </header>
    <main id="beta-content" className={styles.shell}>{children}</main>
    <footer className={styles.footer}><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/abuse">Report abuse</Link></footer>
  </div>;
}
