BEGIN;

-- CreateEnum
CREATE TYPE "EnrollmentSource" AS ENUM ('RETEST', 'OPEN');

-- CreateEnum
CREATE TYPE "FeedbackAuthor" AS ENUM ('BUILDER', 'TESTER');

-- AlterTable
ALTER TABLE "FeedbackReport" ADD COLUMN     "builderReadAt" TIMESTAMP(3),
ADD COLUMN     "retestInviteOffered" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "testerRepliedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "BetaEnrollment" (
    "releaseId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" "EnrollmentSource" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BetaEnrollment_pkey" PRIMARY KEY ("releaseId","userId")
);

-- CreateTable
CREATE TABLE "FeedbackMessage" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "author" "FeedbackAuthor" NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeedbackMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BetaEnrollment_userId_createdAt_idx" ON "BetaEnrollment"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "FeedbackMessage_reportId_createdAt_idx" ON "FeedbackMessage"("reportId", "createdAt");

-- CreateIndex
CREATE INDEX "FeedbackReport_updatedAt_id_idx" ON "FeedbackReport"("updatedAt", "id");

-- AddForeignKey
ALTER TABLE "BetaEnrollment" ADD CONSTRAINT "BetaEnrollment_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BetaEnrollment" ADD CONSTRAINT "BetaEnrollment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedbackMessage" ADD CONSTRAINT "FeedbackMessage_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "FeedbackReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Keep original replies visible as the first entry in their thread.
INSERT INTO "FeedbackMessage" ("id", "reportId", "author", "body", "createdAt")
SELECT 'initial-' || "id", "id", 'BUILDER', "builderReply", COALESCE("repliedAt", "updatedAt")
FROM "FeedbackReport" WHERE length(trim("builderReply")) > 0;

COMMIT;
