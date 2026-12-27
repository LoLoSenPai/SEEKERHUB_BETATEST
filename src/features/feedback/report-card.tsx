import type { FeedbackReport } from "@prisma/client";
import { format } from "date-fns";
import Link from "next/link";
import { Badge } from "@/src/components/ui/badge";
import { FeedbackEvidence } from "@/src/features/feedback/feedback-evidence";
import { sentimentLabels, severityLabels, statusLabels, typeLabels, type ReportEvidence } from "./feedback";

type Report = Pick<FeedbackReport,
  "id" | "title" | "description" | "type" | "severity" | "sentiment" | "createdAt" |
  "status" | "targetVersion" | "targetReleaseId" | "builderReply" | "repliedAt"
> & ReportEvidence;

export function ReportCard({ report, releaseName, href, unread, children }: {
  report: Report;
  releaseName: string;
  href: string;
  unread?: boolean;
  children: React.ReactNode;
}) {
  const type = typeLabels[report.type];
  return (
    <article id={report.id} aria-labelledby={report.id + "-title"}
      className="min-w-0 scroll-mt-24 space-y-4 rounded-2xl border border-border bg-card p-4 [overflow-wrap:anywhere] sm:p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <Link href={href} className="text-sm font-semibold text-brand underline underline-offset-4">{releaseName}</Link>
        <time className="text-xs text-muted-foreground" dateTime={report.createdAt.toISOString()}>
          {format(report.createdAt, "MMM d, yyyy")}
        </time>
      </header>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge variant={report.status === "NEW" ? "neutral" : "brand"}>{statusLabels[report.status]}</Badge>
        {!report.targetReleaseId && report.targetVersion ? <span>Previous version note: {report.targetVersion}</span> : null}
        {report.title !== type && report.title !== type + " feedback" ? <Badge>{type}</Badge> : null}
        {report.severity !== "NONE" ? <span>Severity: {severityLabels[report.severity]}</span> : null}
        {report.sentiment ? <span>Feeling: {sentimentLabels[report.sentiment]}</span> : null}
      </div>
      <div>
        <h2 id={report.id + "-title"} className="text-lg font-semibold">{report.title}</h2>
        <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{report.description}</p>
      </div>
      <FeedbackEvidence report={report} />
      {report.builderReply || unread ? (
        <section className="rounded-xl bg-brand-soft p-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{!report.builderReply ? "New builder update" : unread ? "New builder reply" : "Builder reply"}</h3>
            {report.repliedAt ? <time className="text-xs" dateTime={report.repliedAt.toISOString()}>
              {format(report.repliedAt, "MMM d, yyyy")}
            </time> : null}
          </div>
          {report.builderReply && <p className="mt-2 whitespace-pre-wrap leading-6">{report.builderReply}</p>}
        </section>
      ) : null}
      {children}
    </article>
  );
}
