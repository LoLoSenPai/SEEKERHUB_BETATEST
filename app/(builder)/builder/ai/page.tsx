import Link from "next/link";
import { ArrowUpRight, History, Plug, Terminal } from "lucide-react";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { CopyText, ExistingSetup, NewConnection, Refresh, Revoke } from "@/src/features/ai/controls";
import { actions, modeName, permissions, type Action, type Permission } from "@/src/features/ai/permissions";
import { activeConnection } from "@/src/features/ai/connections";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { prisma } from "@/src/lib/db";
import { requireBuilderSession } from "@/src/lib/session";

const labels: Record<string, string> = {
  ...actions, prepare_upload: "File upload", list_apps: "List apps", list_builds: "List builds",
  get_analytics: "Read analytics", get_feedback: "Read tester feedback",
  list_store_apps: "List Store apps", get_store_feedback: "Read Store feedback",
  get_store_feedback_screenshot: "View Store feedback screenshot",
  get_feedback_screenshot: "View feedback screenshot", upload_image: "Upload image",
  start_upload: "Start APK upload", finalize_upload: "Save APK draft",
};
const stamp = (date: Date) => date.toISOString().slice(0, 16).replace("T", " ") + " UTC";
const actionInfo = { id: true, tool: true, projectName: true, status: true, expiresAt: true, updatedAt: true,
  connection: { select: { name: true } } } as const;

export default async function ConnectionsPage() {
  const { user } = await requireBuilderSession();
  const storeEnabled = isStoreImportEnabled();
  const now = new Date();
  const [apps, connections, pending, history] = await Promise.all([
    prisma.appProject.findMany({ where: { ownerId: user.id, deletedAt: null },
      select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.aiConnection.findMany({ where: { userId: user.id, revokedAt: null, expiresAt: { gt: now } },
      select: { id: true, name: true, mode: true, scopes: true, expiresAt: true, lastUsedAt: true, project: { select: { name: true } } },
      orderBy: { createdAt: "desc" } }),
    prisma.aiAction.findMany({ where: { status: "PENDING", expiresAt: { gt: now }, connection: { userId: user.id, ...activeConnection() } },
      select: actionInfo, orderBy: { createdAt: "desc" }, take: 30 }),
    prisma.aiAction.findMany({ where: { connection: { userId: user.id }, status: { not: "PENDING" } },
      select: actionInfo, orderBy: { updatedAt: "desc" }, take: 30 }),
  ]);
  return <DashboardFrame kind="builder" currentPath="/builder/ai" title="Connect your AI"
    subtitle="Choose how your assistant works with your apps. Change your mind? Revoke access at any time.">
    {pending.length > 0 && <section className="mb-6 grid min-w-0 gap-2">
      <h2 className="text-xl font-bold">Needs your approval</h2>
      {pending.map(item => <Link key={item.id} href={"/builder/ai/" + item.id}
        className="flex items-center justify-between gap-2 rounded-xl border border-brand/40 bg-brand-soft px-4 py-3 hover:border-brand">
        <div className="min-w-0 [overflow-wrap:anywhere]"><strong>{actions[item.tool as Action]}{item.projectName && " · " + item.projectName}</strong>
          <p className="text-sm">{item.connection.name} · Expires {stamp(item.expiresAt)}</p></div>
        <ArrowUpRight aria-hidden="true" size={18} />
      </Link>)}
    </section>}
    {history.some(item => item.status === "APPROVED" && item.expiresAt > now) &&
      <p role="status" className="mb-5 rounded-xl bg-brand-soft p-4 text-sm">Upload approved. Ask your assistant to resume the upload with the approval ID before it expires.</p>}
    <div className="grid min-w-0 grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <NewConnection apps={apps} storeEnabled={storeEnabled} />
      <div className="grid min-w-0 grid-cols-1 gap-6 text-sm [overflow-wrap:anywhere]">
        <section className="min-w-0 rounded-2xl border border-border bg-card p-4 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg font-bold"><Plug size={19} className="shrink-0 text-brand" />Active connections</h2>
            <Refresh />
          </div>
          {!connections.length && <p className="mt-3 leading-6 text-muted-foreground">No active tokens. Your first connection will appear here.</p>}
          {connections.map(item => <div key={item.id} className="mt-4 border-t border-border pt-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0"><strong>{item.name}</strong>
                <p className="font-semibold text-brand">{modeName(item.mode)}</p></div>
              <Revoke id={item.id} />
            </div>
            <p className="mt-2">{item.project?.name ?? "All current and future apps"}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{item.lastUsedAt ? "Last used " + stamp(item.lastUsedAt) : "Not connected yet"}<br />Expires {stamp(item.expiresAt)}</p>
            {item.mode === "LEGACY" && <details className="mt-2"><summary>Permissions</summary><ul className="mt-1 list-inside list-disc">
              <li>App names, builds and analytics</li>
              {item.scopes.map(scope => <li key={scope}>{permissions[scope as Permission]}</li>)}
            </ul></details>}
            <ExistingSetup uploads={item.scopes.some(s => s === "images" || s === "builds")}
              storeEnabled={storeEnabled} hasStore={item.mode !== "LEGACY" && item.scopes.includes("store")} />
          </div>)}
        </section>
        {history.length > 0 && <section className="min-w-0">
          <h2 className="mb-2 flex items-center gap-2 text-lg font-bold"><History size={19} className="text-brand" />Recent activity</h2>
          <ul className="max-h-96 divide-y divide-border overflow-auto">
            {history.map(item => {
              const expired = item.status === "APPROVED" && item.expiresAt <= now;
              const status = expired ? "EXPIRED" : item.status;
              return <li key={item.id} className="py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-1">
                  <strong>{labels[item.tool] ?? item.tool}</strong>
                  <span className={status === "FAILED" ? "text-danger" : "text-brand"}>{status[0] + status.slice(1).toLowerCase()}</span>
                </div>
                <p>{item.connection.name}{item.projectName && " · " + item.projectName}</p>
                {status === "UNKNOWN" && <p>Check the app before retrying. This change may already be live.</p>}
                <p className="text-xs text-muted-foreground">{stamp(item.updatedAt)}</p>
              </li>;
            })}
          </ul>
        </section>}
        <section className="grid min-w-0 gap-3 rounded-2xl border border-border bg-gradient-to-br from-brand-soft to-card p-4 leading-6 sm:p-6">
          <h2 className="flex items-center gap-2 text-lg font-bold"><Terminal size={19} />Try these prompts</h2>
          {[
            ["Find recurring bugs", "Group duplicate reports on my latest beta. Which bugs should I fix first and why?"],
            ...(storeEnabled ? [["Catch up on Store feedback", "List unread Store conversations by app. Draft replies here without sending them or marking anything as read."]] : []),
            ["Plan the next build", "Use my beta feedback to write a short retest checklist for my next release. Don't publish anything."],
          ].map(([label, prompt]) => <details key={label} className="border-b border-border pb-2">
            <summary className="cursor-pointer py-2 font-semibold">{label}</summary>
            <blockquote className="mb-3 border-l-2 border-brand pl-3">{prompt}</blockquote>
            <CopyText label="Copy prompt" value={prompt} />
          </details>)}
          <p className="text-muted-foreground">The local connector uses the SeekerHub API. You don’t need to clone the site or share your source code.</p>
          <div className="flex flex-wrap gap-x-5 gap-y-1 font-semibold text-brand underline underline-offset-4">
            <a download="SKILL.md" href="/skills/seekerhub/SKILL.md">Download the optional skill</a>
            <a href="https://github.com/LoLoSenPai/seekerhub-mcp">Connector source</a>
          </div>
        </section>
      </div>
    </div>
  </DashboardFrame>;
}
