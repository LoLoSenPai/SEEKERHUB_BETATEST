import type { FeedbackReport, FeedbackSeverity, FeedbackStatus, FeedbackType, FeedbackSentiment } from "@prisma/client";

export const typeLabels = {
  GENERAL: "General",
  BUG: "Bug",
  IDEA: "Idea",
  INSTALLATION: "Installation",
} satisfies Record<FeedbackType, string>;

export const sentimentLabels = {
  POSITIVE: "Positive",
  NEUTRAL: "Neutral",
  NEGATIVE: "Negative",
} satisfies Record<FeedbackSentiment, string>;

export const statusLabels = {
  NEW: "New",
  IN_PROGRESS: "In progress",
  READY_TO_RETEST: "Ready to retest",
  FIXED: "Fixed",
  CLOSED: "Closed",
} satisfies Record<FeedbackStatus, string>;

export const severityLabels = {
  NONE: "Not specified",
  LOW: "Minor issue",
  MEDIUM: "Affects use",
  HIGH: "Major feature blocked",
  CRITICAL: "App unusable or serious data loss",
} satisfies Record<FeedbackSeverity, string>;

export function isIssue(type: FeedbackType) {
  return type === "BUG" || type === "INSTALLATION";
}

export function reportDetails(input: {
  type?: FeedbackType;
  severity?: FeedbackSeverity | null;
  title?: string | null;
}) {
  const type = input.type ?? "GENERAL";
  // Untyped clients always sent a title and severity. Preserve both on legacy reports.
  const issue = !input.type || isIssue(type);
  return {
    type,
    title: (issue && input.title) || (type === "GENERAL" ? "General feedback" : typeLabels[type]),
    severity: issue && input.severity ? input.severity : "NONE" as const,
  };
}

export function hasUnreadReply(report: Pick<FeedbackReport, "repliedAt" | "replyReadAt">) {
  return Boolean(report.repliedAt && !report.replyReadAt);
}

// Accessible releases arrive newest first. Never infer a release URL from builder text.
export function indexAppLinks(releases: readonly { id: string; projectId: string; versionName: string }[]) {
  const apps = new Map<string, { latest: string; versions: Map<string, string> }>();
  for (const { id, projectId, versionName } of releases) {
    const app = apps.get(projectId) ?? { latest: id, versions: new Map<string, string>() };
    if (!app.versions.has(versionName)) app.versions.set(versionName, id);
    apps.set(projectId, app);
  }
  return (projectId: string, report: Pick<FeedbackReport, "targetVersion" | "status">) => {
    const app = apps.get(projectId);
    if (!app) return null;
    const ready = report.status === "READY_TO_RETEST" || report.status === "FIXED";
    const target = ready && report.targetVersion ? app.versions.get(report.targetVersion) : null;
    return {
      href: "/tester/releases/" + (target ?? app.latest),
      label: target ? "Retest " + report.targetVersion : "Back to app",
    };
  };
}
