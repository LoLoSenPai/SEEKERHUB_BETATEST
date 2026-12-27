import type { FeedbackReport, FeedbackSeverity, FeedbackStatus, FeedbackType, FeedbackSentiment } from "@prisma/client";
import { testerDisplaySelect } from "@/src/lib/tester-identity";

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
  return Boolean(report.repliedAt && (!report.replyReadAt || report.replyReadAt < report.repliedAt));
}

export type TargetBuild = { id: string; versionName: string; versionCode: number };

export function buildLabel(build: Pick<TargetBuild, "versionName" | "versionCode">) {
  return build.versionName + " (#" + build.versionCode + ")";
}

export type ReportEvidence = Pick<FeedbackReport, "deviceContextJson"> & { screenshot: { reportId: string } | null };

export const reportFollowUpSelect = {
  user: { select: testerDisplaySelect },
  testerRepliedAt: true, builderReadAt: true,
  messages: {
    select: { id: true, author: true, body: true, createdAt: true },
    orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
  },
  screenshot: { select: { reportId: true } },
  deviceContextJson: true,
  targetReleaseId: true,
  retests: {
    select: { id: true, releaseId: true, fixed: true, createdAt: true },
    orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
  },
};
