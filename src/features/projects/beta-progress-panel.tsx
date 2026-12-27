import Link from "next/link";
import { ArrowUpRight, CircleCheck, CircleDashed, RotateCw, TriangleAlert } from "lucide-react";
import { betaSummaries, buildProgress, nextStep } from "./beta-progress";

export async function BetaProgressPanel({ project, release }: {
  project: { id: string; slug: string; ownerId: string };
  release: { id: string; versionName: string; versionCode: number; changelog: string; _count: { feedbackReports: number } };
}) {
  const [summaries, build] = await Promise.all([betaSummaries(project.ownerId, project.id), buildProgress(release)]);
  const summary = summaries.get(project.id);
  const action = nextStep(summary);
  const feedback = "/builder/feedback?app=" + encodeURIComponent(project.slug);
  if (!summary && !build.started && !build.requested) return null;
  return <section aria-label="Beta progress" className="overflow-hidden rounded-2xl border border-border bg-card">
    <div className="app-atmosphere p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold tracking-tight">Beta progress</h2>
        <span className="break-all font-mono text-xs font-bold">v{release.versionName} / #{release.versionCode}</span>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[
          ["Testers requesting APK", build.requested],
          ["Reports on this build", release._count.feedbackReports],
          ...(build.tasks ? [["Completed all tasks", build.started ? `${build.complete} / ${build.started}` : "0"]] : []),
        ].map(([label, count]) => <div key={label} className="flex flex-col-reverse justify-end">
          <dt className="text-xs font-medium">{label}</dt>
          <dd className="text-3xl font-bold tracking-tight tabular-nums">{count}</dd>
        </div>)}
      </dl>
      {build.tasks > 0 && <p className="mt-3 text-xs">Checklist: {build.tasks} {build.tasks === 1 ? "task" : "tasks"}. Completion counts testers who started the checklist.</p>}
    </div>
    {summary && <div className="p-5">
      <h3 className="mb-3 text-sm font-bold">Across all builds</h3>
      <dl className="grid gap-y-2 text-sm sm:grid-cols-2 sm:gap-x-5">
        {[
          { icon: TriangleAlert, label: "Open issues", value: summary?.open },
          { icon: RotateCw, label: "Awaiting retest", value: summary?.waiting },
          { icon: CircleDashed, label: "Marked fixed", value: summary?.fixed },
          { icon: CircleCheck, label: "Tester-confirmed fixes", value: summary?.confirmed },
        ].map(({ icon: Icon, label, value }) => <div key={label} className="flex items-center justify-between gap-2">
          <dt className="flex items-center gap-2"><Icon className="size-4 shrink-0" aria-hidden="true" />{label}</dt>
          <dd className="font-bold tabular-nums">{value ?? 0}</dd>
        </div>)}
      </dl>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-sm">
        <p className={summary.critical ? "font-bold text-danger" : "text-muted-foreground"}>{action ?? "No open issues"}</p>
        <Link href={feedback} className="inline-flex min-h-10 items-center gap-1 font-bold text-brand underline underline-offset-4">
          Review feedback <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
      </div>
      {summary.attempts > 0 && <p className="text-xs text-muted-foreground">{summary.attempts} retest {summary.attempts === 1 ? "result" : "results"} received. Confirmations can overlap with fixes.</p>}
    </div>}
  </section>;
}
