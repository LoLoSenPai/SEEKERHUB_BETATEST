BEGIN;

-- AlterTable
ALTER TABLE "BuilderProfile" ALTER COLUMN "maxStorageBytes" SET DEFAULT 1073741824;

-- AlterTable
ALTER TABLE "FeedbackReport" ADD COLUMN     "notifyByEmail" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "targetReleaseId" TEXT;

-- AlterTable
ALTER TABLE "Release" ADD COLUMN     "invitationDraft" JSONB;

-- CreateTable
CREATE TABLE "FeedbackRetest" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "releaseId" TEXT NOT NULL,
    "fixed" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeedbackRetest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedbackScreenshot" (
    "reportId" TEXT NOT NULL,
    "webp" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeedbackScreenshot_pkey" PRIMARY KEY ("reportId")
);

-- CreateTable
CREATE TABLE "TestCheck" (
    "userId" TEXT NOT NULL,
    "releaseId" TEXT NOT NULL,
    "task" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TestCheck_pkey" PRIMARY KEY ("userId","releaseId","task")
);

-- CreateIndex
CREATE INDEX "FeedbackRetest_reportId_createdAt_idx" ON "FeedbackRetest"("reportId", "createdAt");

-- CreateIndex
CREATE INDEX "FeedbackRetest_releaseId_idx" ON "FeedbackRetest"("releaseId");

-- CreateIndex
CREATE INDEX "FeedbackScreenshot_createdAt_idx" ON "FeedbackScreenshot"("createdAt");

-- CreateIndex
CREATE INDEX "TestCheck_releaseId_userId_idx" ON "TestCheck"("releaseId", "userId");

-- CreateIndex
CREATE INDEX "FeedbackReport_targetReleaseId_idx" ON "FeedbackReport"("targetReleaseId");

-- AddForeignKey
ALTER TABLE "FeedbackReport" ADD CONSTRAINT "FeedbackReport_targetReleaseId_fkey" FOREIGN KEY ("targetReleaseId") REFERENCES "Release"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedbackRetest" ADD CONSTRAINT "FeedbackRetest_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "FeedbackReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedbackRetest" ADD CONSTRAINT "FeedbackRetest_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedbackScreenshot" ADD CONSTRAINT "FeedbackScreenshot_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "FeedbackReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestCheck" ADD CONSTRAINT "TestCheck_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestCheck" ADD CONSTRAINT "TestCheck_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Keep administrative allowances and explicit overrides intact, including
-- custom profiles which happen to match all the old defaults today.
UPDATE "BuilderProfile" AS b SET "maxStorageBytes" = 1073741824
WHERE NOT b."isAdmin" AND b."status" = 'ACTIVE'
  AND b."maxStorageBytes" = 524288000 AND b."maxApkBytes" = 262144000
  AND b."maxProjects" = 1 AND b."maxStoredReleases" = 5
  AND NOT EXISTS (
    SELECT 1 FROM "AuditLog" a WHERE a."targetType" = 'BuilderProfile'
      AND a."targetId" = b."id" AND a."action" = 'builder.quota_updated'
  );

-- Resolve legacy text targets only if one build in the entire app matches.
UPDATE "FeedbackReport" AS f SET "targetReleaseId" = t.id
FROM "Release" r JOIN (
  SELECT "projectId", "versionName", min("id") AS id FROM "Release"
  WHERE "status" = 'PUBLISHED'
  GROUP BY "projectId", "versionName" HAVING count(*) = 1
) t ON r."projectId" = t."projectId"
WHERE f."releaseId" = r."id" AND f."targetVersion" = t."versionName";

COMMIT;
