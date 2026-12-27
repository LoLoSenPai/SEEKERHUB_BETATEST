import type { FeedbackRetest } from "@prisma/client";

type Result = Pick<FeedbackRetest, "id" | "releaseId" | "fixed" | "createdAt">;
const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function RetestHistory({ results, label }: { results: Result[]; label: (releaseId: string) => string | undefined }) {
  if (!results.length) return null;
  return (
    <section className="mt-4 text-sm">
      <h3 className="font-semibold">Retest history</h3>
      <ol className="mt-2 grid gap-2">
        {results.map(result => (
          <li key={result.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <strong>{result.fixed ? "Fixed" : "Still happening"}</strong>
            <span>{label(result.releaseId) ?? "Build unavailable"}</span>
            <time className="text-xs text-muted-foreground" dateTime={result.createdAt.toISOString()}>
              {date.format(result.createdAt)} UTC
            </time>
          </li>
        ))}
      </ol>
    </section>
  );
}
