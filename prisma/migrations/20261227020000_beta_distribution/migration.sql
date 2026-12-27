BEGIN;

-- CreateEnum
CREATE TYPE "BetaMode" AS ENUM ('UNLISTED', 'PUBLIC');

-- CreateEnum
CREATE TYPE "BetaCategory" AS ENUM ('GAMES', 'DEFI', 'SOCIAL', 'TOOLS', 'OTHER');

-- CreateEnum
CREATE TYPE "BetaReview" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED');

-- AlterTable
ALTER TABLE "AppProject" ADD COLUMN     "approvedSignerSha256" TEXT,
ADD COLUMN     "betaSuspendedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "BuildAsset" ADD COLUMN     "signerSha256" TEXT;

-- CreateTable
CREATE TABLE "BetaListing" (
    "id" TEXT NOT NULL,
    "releaseId" TEXT NOT NULL,
    "mode" "BetaMode" NOT NULL,
    "category" "BetaCategory" NOT NULL,
    "review" "BetaReview" NOT NULL DEFAULT 'PENDING',
    "publisherName" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "testingFocus" TEXT NOT NULL,
    "mediaIds" TEXT[],
    "maxSeats" INTEGER,
    "closesAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BetaListing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BetaReport" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "userId" TEXT,
    "reason" TEXT NOT NULL,
    "details" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "BetaReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BetaListing_releaseId_key" ON "BetaListing"("releaseId");

-- CreateIndex
CREATE INDEX "BetaListing_mode_review_closedAt_createdAt_idx" ON "BetaListing"("mode", "review", "closedAt", "createdAt");

-- CreateIndex
CREATE INDEX "BetaListing_review_updatedAt_idx" ON "BetaListing"("review", "updatedAt");

-- CreateIndex
CREATE INDEX "BetaReport_resolvedAt_createdAt_idx" ON "BetaReport"("resolvedAt", "createdAt");

-- CreateIndex
CREATE INDEX "BetaReport_userId_idx" ON "BetaReport"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "BetaReport_listingId_userId_key" ON "BetaReport"("listingId", "userId");

-- AddForeignKey
ALTER TABLE "BetaListing" ADD CONSTRAINT "BetaListing_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BetaReport" ADD CONSTRAINT "BetaReport_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "BetaListing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BetaReport" ADD CONSTRAINT "BetaReport_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "BetaListing" ADD CONSTRAINT "BetaListing_positive_seats" CHECK ("maxSeats" IS NULL OR "maxSeats" > 0);
ALTER TABLE "BetaListing" ADD CONSTRAINT "BetaListing_feature_approved_only" CHECK (NOT "featured" OR ("mode" = 'PUBLIC' AND "review" = 'APPROVED'));

COMMIT;
