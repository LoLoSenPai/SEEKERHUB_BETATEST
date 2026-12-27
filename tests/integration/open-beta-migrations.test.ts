import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "pg";
import { expect, it } from "vitest";

it.skipIf(process.env.RUN_INTEGRATION_TESTS !== "true")(
  "upgrades the previous private schema in place, preserving replies and publishing nothing",
  async () => {
    const url = new URL(process.env.DATABASE_URL!);
    if (!["localhost", "127.0.0.1"].includes(url.hostname) || !url.pathname.includes("test")) throw new Error("Local test database required.");
    const db = new Client({ connectionString: url.toString() });
    const schema = "rehearsal_" + randomUUID().replaceAll("-", "");
    // Run the historic DDL in an isolated namespace. Never commit any rehearsal data.
    await db.connect();
    try {
      await db.query("BEGIN");
      await db.query(`CREATE SCHEMA "${schema}"`);
      await db.query(`SET LOCAL search_path TO "${schema}"`);
      const root = join(process.cwd(), "prisma", "migrations");
      const versions = (await readdir(root)).filter(v => /^\d{14}_/.test(v) && v <= "20261227030000_package_continuity").sort();
      const cutover = versions.indexOf("20261227010000_retest_conversations");
      expect(cutover).toBeGreaterThan(0);
      async function apply(version: string) {
        const sql = (await readFile(join(root, version, "migration.sql"), "utf8"))
          .replace(/^CREATE SCHEMA IF NOT EXISTS "public";\s*$/m, "")
          .replace(/^BEGIN;\s*$/m, "").replace(/^COMMIT;\s*$/m, "");
        if (/\b(?:COMMIT|ROLLBACK)\s*;|"public"\./i.test(sql)) throw new Error("Unexpected transaction or schema in " + version);
        await db.query(sql);
      }
      for (const version of versions.slice(0, cutover)) await apply(version);
      await db.query(`
        INSERT INTO "User" (id, name, email, "updatedAt") VALUES ('person','User','local@example.test',now());
        INSERT INTO "AppProject" (id, "ownerId", slug, name, "updatedAt") VALUES ('app','person','private','Keep private',now());
        INSERT INTO "Release" (id, "projectId", "createdById", "versionName", "versionCode", changelog, "updatedAt")
          VALUES ('release','app','person','1',1,'Private notes',now());
        INSERT INTO "FeedbackReport" (id, "releaseId", "userId", title, description, severity, "builderReply", "repliedAt", "updatedAt")
          VALUES ('old','release','person','Old issue','Details','HIGH','Original reply','2025-01-03',now()),
            ('none','release','person','Fresh issue','Details','LOW',NULL,NULL,now());
      `);
      for (const version of versions.slice(cutover)) await apply(version);
      expect((await db.query('SELECT "reportId", author, body, "createdAt" FROM "FeedbackMessage"')).rows)
        .toEqual([{ reportId: "old", author: "BUILDER", body: "Original reply", createdAt: new Date(2025, 0, 3) }]);
      expect((await db.query('SELECT "retestInviteOffered" FROM "FeedbackReport"')).rows)
        .toEqual([{ retestInviteOffered: false }, { retestInviteOffered: false }]);
      expect((await db.query('SELECT name, "betaSuspendedAt", "approvedSignerSha256" FROM "AppProject"')).rows)
        .toEqual([{ name: "Keep private", betaSuspendedAt: null, approvedSignerSha256: null }]);
      expect((await db.query('SELECT id FROM "BetaListing"')).rows).toEqual([]);
      expect((await db.query('SELECT "releaseId" FROM "BetaEnrollment"')).rows).toEqual([]);
    } finally {
      try { await db.query("ROLLBACK"); } finally { await db.end(); }
    }
  }, 30_000,
);
