import Link from "next/link";
import { Compass, Grid2X2, MessageSquare, PlugZap, Trash2, UserRound } from "lucide-react";
import { BrandIcon } from "@/src/components/brand/brand-icon";
import { AccountMenu } from "@/src/components/layout/account-menu";
import { WorkspaceSwitcher } from "@/src/components/layout/workspace-switcher";
import { LinkProgress } from "@/src/components/layout/link-progress";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { cn } from "@/src/lib/utils";

const builderItems = [
  { href: "/builder", label: "My apps", icon: Grid2X2 },
  { href: "/builder/feedback", label: "Feedback", icon: MessageSquare },
  { href: "/builder/ai", label: "Connect AI", icon: PlugZap },
  { href: "/builder/trash", label: "Trash", icon: Trash2 },
];
const exploreItem = { href: "/explore", label: "Explore", icon: Compass };
const testerItems = [
  { href: "/tester", label: "My betas", icon: Grid2X2 },
  { href: "/tester/feedback", label: "Feedback", icon: MessageSquare },
  { href: "/tester/account", label: "Account", icon: UserRound },
];

export function DashboardFrame({ kind, currentPath, title, subtitle, isGuest = false,
  identityLabel = "Signed in", identityName, identityWalletAddress, compactHeader = false, customHeader, children, projectHeader = false,
}: {
  kind: "builder" | "tester"; currentPath: string; title: string; subtitle: string;
  isGuest?: boolean; identityLabel?: string; identityName?: string; identityWalletAddress?: string;
  customHeader?: React.ReactNode;
  projectHeader?: boolean; compactHeader?: boolean; children: React.ReactNode;
}) {
  const explore = openBetasEnabled();
  const items = kind === "builder"
    ? explore ? [...builderItems, exploreItem] : builderItems
    : explore ? [exploreItem, ...testerItems] : testerItems;
  const compactTester = kind === "tester" && compactHeader;
  const active = (href: string) => currentPath === href ||
    (href === "/builder" && currentPath.startsWith("/builder/apps/")) ||
    (href === "/explore" && currentPath.startsWith("/beta/")) ||
    (href === "/tester" && currentPath.startsWith("/tester/releases/")) ||
    (href === "/tester/account" && currentPath === "/tester/upgrade");
  const account = { kind, isGuest, identityLabel, identityName, walletAddress: identityWalletAddress };
  return (
    <div className="workspace min-h-screen min-w-0 bg-background [--rail:clamp(15rem,21.1vw,19.5rem)] [--gutter:1rem] sm:[--gutter:1.75rem] xl:[--gutter:2rem]">
      <a href="#workspace-content" className="sr-only z-[80] rounded-lg bg-primary p-3 text-primary-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4">Skip to content</a>
      <aside className="workspace-sidebar fixed inset-y-0 left-0 z-40 hidden w-[var(--rail)] flex-col px-4 lg:flex">
        <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4 pt-7 pb-4">
          <Link href="/dashboard" className="brand-lockup mb-8 ml-2 text-[clamp(1.65rem,2.35vw,2.25rem)]"><BrandIcon size={64} />SeekerHub</Link>
          <WorkspaceSwitcher current={kind === "builder" ? "publishing" : "testing"} />
          <nav aria-label="Workspace" className="mt-6 grid gap-1">
            {items.map(({ href, label, icon: Icon }) => <div key={href} className={kind === "builder" && href === "/explore" ? "mt-3 border-t border-border pt-3" : undefined}>
              <Link href={href} aria-current={active(href) ? "page" : undefined}
                className={cn("sidebar-link flex items-center gap-3.5 rounded-lg px-4 py-3 font-semibold", active(href) && "sidebar-link-active")}>
                <Icon className="size-[1.25em]" aria-hidden="true" />{label}<LinkProgress label={label} />
              </Link>
            </div>)}
          </nav>
        </div>
        <div className="shrink-0 border-t border-border py-3">
          <AccountMenu {...account} placement="sidebar" />
        </div>
      </aside>
      <div className="lg:pl-[var(--rail)]">
        <header className="workspace-bar min-w-0 items-center gap-y-2 border-b border-border bg-panel px-4 py-1.5 lg:hidden">
          <Link href="/dashboard" aria-label="SeekerHub" className="brand-lockup justify-self-start">
            <BrandIcon size={64} /><span>SeekerHub</span>
          </Link>
          {!compactTester && <WorkspaceSwitcher current={kind === "builder" ? "publishing" : "testing"} />}
          <AccountMenu {...account} />
        </header>
        <div className={cn("mx-auto w-full min-w-0 max-w-[1500px] px-[var(--gutter)] pb-28 lg:pb-12", !projectHeader && (compactTester ? "sm:pt-5 lg:pt-8" : "pt-6 lg:pt-8"))}>
          <main id="workspace-content" tabIndex={-1} className="min-w-0 outline-none">
          {customHeader ?? (!compactHeader && <div className="mb-6 min-w-0">
            <h1 className="text-3xl font-extrabold tracking-tight [overflow-wrap:anywhere] sm:text-4xl">
              {title}
            </h1>
            {subtitle && <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">{subtitle}</p>}
          </div>)}
          {children}
          </main>
        </div>
      </div>
      <nav aria-label="Mobile workspace" className={cn(
        "fixed inset-x-0 bottom-0 z-40 grid border-t border-border bg-surface pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden",
        items.length === 5 ? "grid-cols-5 text-center" : items.length === 4 ? "grid-cols-4 px-1 text-center [overflow-wrap:anywhere]" : "grid-cols-3 gap-2 px-3",
      )}>
        {items.map(({ href, label, icon: Icon }) => <Link key={href} href={href} aria-current={active(href) ? "page" : undefined} className={cn("flex min-h-14 flex-col items-center justify-center gap-1 text-xs", active(href) ? "font-extrabold text-brand" : "font-semibold hover:text-brand")}>
          <span className="flex h-6 items-center justify-center has-[.link-progress]:[&>svg]:hidden"><Icon className="size-5" aria-hidden="true" /><LinkProgress label={label} /></span>{href === "/builder/ai" ? "AI" : label}
        </Link>)}
      </nav>
    </div>
  );
}
