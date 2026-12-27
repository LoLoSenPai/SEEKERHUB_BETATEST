import Link from "next/link";
import { Compass, Grid2X2, MessageSquare, Plus, Trash2, UserRound } from "lucide-react";
import { BrandIcon } from "@/src/components/brand/brand-icon";
import { AccountMenu } from "@/src/components/layout/account-menu";
import { WorkspaceSwitcher } from "@/src/components/layout/workspace-switcher";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { cn } from "@/src/lib/utils";

const builderItems = [
  { href: "/builder", label: "My apps", icon: Grid2X2 },
  { href: "/builder/feedback", label: "Feedback", icon: MessageSquare },
  { href: "/builder/trash", label: "Trash", icon: Trash2 },
];
const exploreItem = { href: "/explore", label: "Explore", icon: Compass };
const testerItems = [
  { href: "/tester", label: "My betas", icon: Grid2X2 },
  { href: "/tester/feedback", label: "Feedback", icon: MessageSquare },
  { href: "/tester/account", label: "Account", icon: UserRound },
];

export function DashboardFrame({ kind, currentPath, title, subtitle, isGuest = false,
  identityLabel = "Signed in", identityWalletAddress, projectLinks = [], compactHeader = false, customHeader, children,
}: {
  kind: "builder" | "tester"; currentPath: string; title: string; subtitle: string;
  isGuest?: boolean; identityLabel?: string; identityWalletAddress?: string;
  customHeader?: React.ReactNode;
  projectLinks?: Array<{ slug: string; name: string }>; compactHeader?: boolean; children: React.ReactNode;
}) {
  const items = kind === "builder" ? builderItems : openBetasEnabled() ? [exploreItem, ...testerItems] : testerItems;
  const compactTester = kind === "tester" && compactHeader;
  const active = (href: string) => currentPath === href ||
    (href === "/builder" && currentPath.startsWith("/builder/apps/")) ||
    (href === "/explore" && currentPath.startsWith("/beta/")) ||
    (href === "/tester" && currentPath.startsWith("/tester/releases/")) ||
    (href === "/tester/account" && currentPath === "/tester/upgrade");
  const account = <AccountMenu kind={kind} isGuest={isGuest} identityLabel={identityLabel} walletAddress={identityWalletAddress} />;
  return (
    <div className="workspace min-h-screen min-w-0 bg-background [--rail:clamp(15rem,20.5vw,19.75rem)]">
      <a href="#workspace-content" className="sr-only z-[80] rounded-lg bg-primary p-3 text-primary-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4">Skip to content</a>
      <aside className="workspace-sidebar fixed inset-y-0 left-0 z-40 hidden w-[var(--rail)] flex-col px-4 pt-8 lg:flex">
        <Link href="/dashboard" className="brand-lockup mb-8 self-center text-[clamp(1.7rem,2.4vw,2.35rem)]"><BrandIcon size={64} />SeekerHub</Link>
        <WorkspaceSwitcher current={kind === "builder" ? "publishing" : "testing"} />
        <nav aria-label="Workspace" className="mt-7 grid gap-1.5">
          {items.map(({ href, label, icon: Icon }) => <Link key={href} href={href} aria-current={active(href) ? "page" : undefined} className={cn("sidebar-link flex items-center gap-3.5 rounded-xl px-4 py-3 font-semibold xl:text-lg", active(href) && "sidebar-link-active")}><Icon className="size-[1.25em]" aria-hidden="true" />{label}</Link>)}
        </nav>
        {kind === "builder" ? <div className="mt-3 border-t border-border pt-3"><Link href="/builder/apps/new" className="sidebar-link flex items-center gap-3.5 rounded-xl px-4 py-3 font-semibold xl:text-lg"><Plus className="size-[1.25em]" aria-hidden="true" />New app</Link></div> : null}
        {projectLinks.length ? <div className="mt-3 min-h-0 shrink overflow-y-auto border-t border-border pt-4"><p className="px-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">My apps</p><div className="mt-2 grid gap-1">{projectLinks.map(project => <Link key={project.slug} href={`/builder/apps/${project.slug}`} className="sidebar-link flex min-w-0 items-center gap-3 rounded-xl px-3 py-2.5 text-sm"><Grid2X2 className="size-4 shrink-0" aria-hidden="true" /><span className="truncate">{project.name}</span></Link>)}</div></div> : null}
        <div aria-hidden="true" className="sidebar-scene" />
        <div className="shrink-0 border-t border-border py-3">
          {account}
        </div>
      </aside>
      <div className="lg:pl-[var(--rail)]">
        <header className="min-w-0 space-y-2 border-b border-border bg-panel px-4 py-1.5 lg:hidden">
          <div className="flex items-center justify-between gap-4"><Link href="/dashboard" className="brand-lockup"><BrandIcon size={64} />SeekerHub</Link>{account}</div>
          {!compactTester && <WorkspaceSwitcher current={kind === "builder" ? "publishing" : "testing"} />}
        </header>
        <div className={cn("mx-auto w-full min-w-0 max-w-[1500px] px-4 pb-28 sm:px-7 lg:px-8 lg:pb-12 lg:pt-8", compactTester ? "sm:pt-5" : "pt-6")}>
          <main id="workspace-content" tabIndex={-1} className="min-w-0 outline-none">
          {customHeader ?? (!compactHeader && <div className="mb-6 min-w-0">
            <h1 className="flex items-center gap-3 text-3xl font-extrabold tracking-tight sm:text-4xl xl:text-[2.75rem]">
              <span className="brand-sun" aria-hidden="true" /><span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
            </h1>
            {subtitle && <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">{subtitle}</p>}
          </div>)}
          {children}
          </main>
        </div>
      </div>
      <nav aria-label="Mobile workspace" className={cn(
        "fixed inset-x-0 bottom-0 z-40 grid border-t border-border bg-surface pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden",
        items.length === 4 ? "grid-cols-4 px-1 text-center [overflow-wrap:anywhere]" : "grid-cols-3 gap-2 px-3",
      )}>
        {items.map(({ href, label, icon: Icon }) => <Link key={href} href={href} aria-current={active(href) ? "page" : undefined} className={cn("flex min-h-14 flex-col items-center justify-center gap-1 text-xs", active(href) ? "font-extrabold text-brand" : "font-semibold hover:text-brand")}><Icon className="size-6" aria-hidden="true" />{label}</Link>)}
      </nav>
    </div>
  );
}
