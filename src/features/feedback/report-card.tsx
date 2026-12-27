import type { FeedbackReport } from "@prisma/client";
import { format } from "date-fns";
import Link from "next/link";
import { Badge } from "@/src/components/ui/badge";
import { FeedbackEvidence } from "@/src/features/feedback/feedback-evidence";
import { Conversation, type ReportConversation } from "./conversation";
import { sentimentLabels, severityLabels, statusLabels, typeLabels, type ReportEvidence } from "./feedback";
import { TesterReplyForm } from "./report-actions";

type Report = Pick<FeedbackReport,
  "id" | "title" | "description" | "type" | "severity" | "sentiment" | "createdAt" |
  "status" | "targetVersion" | "targetReleaseId" | "updatedAt"
> & ReportEvidence & ReportConversation;

export function ReportCard({ report, releaseName, href, unread, canReply, retestAction, children }: {
  report: Report;
  releaseName: string;
  href: string;
  unread?: boolean;
  canReply?: boolean;
  retestAction?: React.ReactNode;
  children?: React.ReactNode;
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
      <Conversation report={report} unread={unread} />
      {retestAction}
      {canReply && <TesterReplyForm id={report.id} updatedAt={report.updatedAt.toISOString()} />}
      {children}
    </article>
  );
}
