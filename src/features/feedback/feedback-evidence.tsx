import { ImageIcon } from "lucide-react";

export function FeedbackEvidence({ report }: {
  report: { id: string; deviceContextJson?: unknown; screenshot?: { reportId: string } | null };
}) {
  const device = report.deviceContextJson;
  const info = device && typeof device === "object" && "platform" in device && "browser" in device &&
    typeof device.platform === "string" && typeof device.browser === "string"
    ? device.platform + " / " + device.browser : null;
  if (!info && !report.screenshot) return null;
  return <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
    {info && <span className="text-muted-foreground">Sent from {info}</span>}
    {report.screenshot && <a className="inline-flex min-h-11 items-center gap-2 font-semibold text-brand underline"
      href={`/api/feedback/${report.id}/screenshot`} target="_blank" rel="noreferrer">
      <ImageIcon className="size-4" aria-hidden="true" />Open screenshot<span className="sr-only"> in a new tab</span>
    </a>}
  </div>;
}
