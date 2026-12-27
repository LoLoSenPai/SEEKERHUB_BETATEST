import { Prisma } from "@prisma/client";
import { prisma } from "@/src/lib/db";
import { taskIndexes } from "@/src/features/tester/test-tasks";

type Summary = {
  projectId: string;
  open: number;
  critical: number;
  waiting: number;
  fixed: number;
  confirmed: number;
  attempts: number;
};

// Keep unresolved reports from earlier releases visible. Count reports once,
// even if a tester has repeated a retest on several builds.
export async function betaSummaries(ownerId: string, projectId?: string) {
  const rows = await prisma.$queryRaw<Summary[]>`
    SELECT p.id AS "projectId",
      COUNT(*) FILTER (WHERE f.status IN ('NEW','IN_PROGRESS') AND f.type IN ('BUG','INSTALLATION'))::int AS open,
      COUNT(*) FILTER (WHERE f.status IN ('NEW','IN_PROGRESS') AND f.type IN ('BUG','INSTALLATION')
        AND f.severity = 'CRITICAL')::int AS critical,
      COUNT(*) FILTER (WHERE f.status = 'READY_TO_RETEST')::int AS waiting,
      COUNT(*) FILTER (WHERE f.status = 'FIXED')::int AS fixed,
      COUNT(*) FILTER (WHERE f.status IN ('FIXED','CLOSED') AND last.fixed)::int AS confirmed,
      COALESCE(SUM(last.attempts),0)::int AS attempts
    FROM "AppProject" p
    JOIN "Release" r ON r."projectId" = p.id AND r."deletedAt" IS NULL
    JOIN "FeedbackReport" f ON f."releaseId" = r.id
    LEFT JOIN LATERAL (
      SELECT t.fixed, COUNT(*) OVER () AS attempts FROM "FeedbackRetest" t
      WHERE t."reportId" = f.id ORDER BY t."createdAt" DESC, t.id DESC LIMIT 1
    ) last ON true
    WHERE p."ownerId" = ${ownerId} AND p."deletedAt" IS NULL
      ${projectId ? Prisma.sql`AND p.id = ${projectId}` : Prisma.empty}
    GROUP BY p.id`;
  return new Map(rows.map(row => [row.projectId, row]));
}

export async function buildProgress(release: { id: string; changelog: string }) {
  const tasks = taskIndexes(release.changelog);
  const [row] = await prisma.$queryRaw<{ requested: number; complete: number; started: number }[]>`
    SELECT
      (SELECT COUNT(DISTINCT "userId")::int FROM "DownloadEvent" WHERE "releaseId" = ${release.id}) AS requested,
      COUNT(*) FILTER (WHERE checked = ${tasks.length})::int AS complete,
      COUNT(*)::int AS started
    FROM (
      SELECT COUNT(*) AS checked FROM "TestCheck"
      WHERE "releaseId" = ${release.id} AND task IN (${Prisma.join(tasks.length ? tasks : [-1])})
      GROUP BY "userId"
    ) totals`;
  return { ...row, tasks: tasks.length };
}

export function nextStep(summary?: Summary) {
  if (summary?.critical) return `${summary.critical} critical ${summary.critical === 1 ? "issue" : "issues"} open`;
  if (summary?.open) return `${summary.open} open ${summary.open === 1 ? "issue" : "issues"}`;
  if (summary?.waiting) return `${summary.waiting} awaiting retest`;
  return null;
}
