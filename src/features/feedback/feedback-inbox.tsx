import type { ComponentProps } from "react";
import type { TesterDisplay } from "@/src/lib/tester-identity";
import { getProjectTesterLabel } from "@/src/lib/tester-identity.server";
import { FeedbackInboxClient, type InboxReport } from "./feedback-inbox-client";

export { InboxPicker } from "./feedback-inbox-client";

type SourceReport = Omit<InboxReport, "testerLabel"> & { user: TesterDisplay };
type Props = Omit<ComponentProps<typeof FeedbackInboxClient>, "reports"> & { reports: SourceReport[] };

// Keep the client payload allowlisted, including nested relations and the device JSON.
function toInboxReport(report: SourceReport): InboxReport {
  const { release, deviceContextJson: device } = report;
  const { name, slug } = release.project;
  return {
    id: report.id, title: report.title, description: report.description, type: report.type,
    severity: report.severity, sentiment: report.sentiment, status: report.status,
    createdAt: report.createdAt, updatedAt: report.updatedAt, targetVersion: report.targetVersion,
    targetReleaseId: report.targetReleaseId, builderReply: report.builderReply, repliedAt: report.repliedAt,
    testerRepliedAt: report.testerRepliedAt, builderReadAt: report.builderReadAt,
    testerLabel: getProjectTesterLabel(slug, report.user),
    release: { id: release.id, versionName: release.versionName, versionCode: release.versionCode, project: { name, slug } },
    messages: report.messages?.map(({ id, author, body, createdAt }) => ({ id, author, body, createdAt })),
    retests: report.retests.map(({ id, releaseId, fixed, createdAt }) => ({ id, releaseId, fixed, createdAt })),
    screenshot: report.screenshot && { reportId: report.screenshot.reportId },
    deviceContextJson: device && typeof device === "object" && "platform" in device && "browser" in device &&
      typeof device.platform === "string" && typeof device.browser === "string"
      ? { platform: device.platform, browser: device.browser } : null,
  };
}

export function FeedbackInbox({ reports, ...props }: Props) {
  return <FeedbackInboxClient {...props} reports={reports.map(toInboxReport)} />;
}
