import { Prisma } from "@prisma/client";
import { prisma } from "@/src/lib/db";
import { sources, surfaces, type TrafficEvent } from "./dimensions";
import { impactPeriod, summarizeTraffic, type ImpactReport, type Totals, type TrafficRow } from "./report";

export async function recordTraffic(events: TrafficEvent[], now: Date, db: Prisma.TransactionClient = prisma) {
  const day = now.toISOString().slice(0, 10);
  const rows = events.map(([surface, source]) => Prisma.sql`(${surface}::text, ${source}::text)`);
  await db.$executeRaw`
    INSERT INTO "TrafficDaily" ("day", "surface", "source", "count")
    SELECT ${day}::date, surface, source, count(*)::int
    FROM (VALUES ${Prisma.join(rows)}) AS events(surface, source)
    GROUP BY surface, source ORDER BY surface, source
    ON CONFLICT ("day", "surface", "source")
    DO UPDATE SET "count" = "TrafficDaily"."count" + EXCLUDED."count"
  `;
}

export async function getImpact(input: unknown, now = new Date(), db: Prisma.TransactionClient = prisma): Promise<ImpactReport> {
  const period = impactPeriod(input, now);
  // Prisma DateTime columns here are UTC timestamps without a time zone.
  const start = period.start.toISOString();
  const end = now.toISOString();
  const createdInPeriod = Prisma.sql`"createdAt" >= ${start}::timestamp AND "createdAt" < ${end}::timestamp`;

  const [totals] = await db.$queryRaw<Totals[]>`
    WITH actions AS (
      SELECT "userId", "releaseId", "createdAt", 'apk' AS kind, false AS fixed
      FROM "DownloadEvent" WHERE ${createdInPeriod}
      UNION ALL
      SELECT "userId", "releaseId", "createdAt", 'report', false
      FROM "FeedbackReport" WHERE ${createdInPeriod}
      UNION ALL
      SELECT f."userId", t."releaseId", t."createdAt", 'retest', t.fixed
      FROM "FeedbackRetest" t JOIN "FeedbackReport" f ON f.id = t."reportId"
      WHERE t."createdAt" >= ${start}::timestamp AND t."createdAt" < ${end}::timestamp
    ), attributed AS (
      SELECT a.*, r."projectId", p."ownerId",
             u."isAnonymous" = false AND u.id <> p."ownerId" AS external
      FROM actions a JOIN "Release" r ON r.id = a."releaseId"
      JOIN "AppProject" p ON p.id = r."projectId"
      LEFT JOIN "User" u ON u.id = a."userId"
    ), activity AS (
      SELECT count(DISTINCT "projectId") AS apps, count(DISTINCT "userId") AS testers,
             count(DISTINCT "userId") FILTER (WHERE external) AS "communityTesters",
             count(DISTINCT "ownerId") FILTER (WHERE external) AS "communityPublishers",
             count(DISTINCT "projectId") FILTER (WHERE external AND kind = 'report') AS "communityApps",
             count(*) FILTER (WHERE external AND fixed) AS "communityFixes",
             count(*) FILTER (WHERE kind = 'apk') AS requests,
             count(*) FILTER (WHERE kind = 'report') AS reports,
             count(*) FILTER (WHERE kind = 'retest') AS retests,
             count(*) FILTER (WHERE fixed) AS fixed
      FROM attributed
    ), cohort AS (
      SELECT u.id, b."userId" IS NOT NULL AS builder, min(a."createdAt") AS first_test
      FROM "User" u
      LEFT JOIN "BuilderProfile" b ON b."userId" = u.id
        AND b."createdAt" >= u."createdAt" AND b."createdAt" < ${end}::timestamp
      LEFT JOIN actions a ON a."userId" = u.id AND a."createdAt" >= u."createdAt"
      WHERE NOT u."isAnonymous" AND u."createdAt" >= ${start}::timestamp AND u."createdAt" < ${end}::timestamp
      GROUP BY u.id, b."userId"
    ), conversions AS (
      SELECT count(*) AS accounts, count(*) FILTER (WHERE builder) AS builders,
             count(first_test) AS "firstTests", count(first_test) FILTER (WHERE builder) AS both_roles,
             count(*) FILTER (WHERE builder OR first_test IS NOT NULL) AS activated
      FROM cohort
    )
    SELECT activity.*, accounts, builders, "firstTests", both_roles AS "both", activated,
      (SELECT count(*) FROM "Release" WHERE status IN ('PUBLISHED', 'ARCHIVED')
        AND "publishedAt" >= ${start}::timestamp AND "publishedAt" < ${end}::timestamp) AS publications,
      (SELECT count(DISTINCT "userId") FROM "Wallet"
        WHERE "seekerGenesisVerifiedAt" >= ${start}::timestamp AND "seekerGenesisVerifiedAt" < ${end}::timestamp) AS sgt
    FROM activity CROSS JOIN conversions
  `;
  const rows = await db.$queryRaw<TrafficRow[]>`
    SELECT surface, source, sum("count") AS total FROM "TrafficDaily"
    WHERE day BETWEEN ${start.slice(0, 10)}::date AND ${period.today}::date
      AND surface IN (${Prisma.join(surfaces)}) AND source IN (${Prisma.join(sources)})
    GROUP BY surface, source ORDER BY surface, source
  `;
  return { period, totals, traffic: summarizeTraffic(rows) };
}
