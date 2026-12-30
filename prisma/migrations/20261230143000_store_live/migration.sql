BEGIN;
-- AlterTable
ALTER TABLE "StoreLink" ADD COLUMN     "isPublic" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "listingName" TEXT,
ADD COLUMN     "liveId" UUID NOT NULL DEFAULT gen_random_uuid(),
ADD COLUMN     "verifiedListing" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "StoreThread" (
    "id" UUID NOT NULL,
    "projectId" TEXT NOT NULL,
    "versionCode" INTEGER NOT NULL,
    "installedVersion" TEXT,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "type" "FeedbackType" NOT NULL,
    "description" TEXT NOT NULL,
    "status" "FeedbackStatus" NOT NULL DEFAULT 'NEW',
    "retestVersionCode" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreMessage" (
    "id" TEXT NOT NULL,
    "threadId" UUID NOT NULL,
    "author" "FeedbackAuthor" NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreScreenshot" (
    "threadId" UUID NOT NULL,
    "webp" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreScreenshot_pkey" PRIMARY KEY ("threadId")
);

-- CreateIndex
CREATE INDEX "StoreThread_projectId_updatedAt_id_idx" ON "StoreThread"("projectId", "updatedAt", "id");

-- CreateIndex
CREATE INDEX "StoreThread_userId_projectId_updatedAt_id_idx" ON "StoreThread"("userId", "projectId", "updatedAt", "id");

-- CreateIndex
CREATE INDEX "StoreMessage_threadId_createdAt_idx" ON "StoreMessage"("threadId", "createdAt");

-- CreateIndex
CREATE INDEX "StoreScreenshot_createdAt_idx" ON "StoreScreenshot"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "StoreLink_liveId_key" ON "StoreLink"("liveId");

-- AddForeignKey
ALTER TABLE "StoreThread" ADD CONSTRAINT "StoreThread_projectId_versionCode_fkey" FOREIGN KEY ("projectId", "versionCode") REFERENCES "StoreVersion"("projectId", "versionCode") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreThread" ADD CONSTRAINT "StoreThread_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreThread" ADD CONSTRAINT "StoreThread_projectId_retestVersionCode_fkey" FOREIGN KEY ("projectId", "retestVersionCode") REFERENCES "StoreVersion"("projectId", "versionCode") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreMessage" ADD CONSTRAINT "StoreMessage_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "StoreThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreScreenshot" ADD CONSTRAINT "StoreScreenshot_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "StoreThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Manual review is still required when no authoritative Store binding is available.
ALTER TABLE "StoreLink"
    DROP CONSTRAINT "StoreLink_active_review",
    ADD CONSTRAINT "StoreLink_active_review" CHECK ("status" <> 'ACTIVE' OR
        ("approvedAt" IS NOT NULL AND ("approvedBy" IS NOT NULL OR "verifiedListing"))),
    ADD CONSTRAINT "StoreLink_public_active" CHECK (NOT "isPublic" OR "status" = 'ACTIVE');

ALTER TABLE "StoreThread" ADD CONSTRAINT "StoreThread_retest_target"
    CHECK ("status" NOT IN ('FIXED', 'READY_TO_RETEST') OR "retestVersionCode" IS NOT NULL);
COMMIT;
