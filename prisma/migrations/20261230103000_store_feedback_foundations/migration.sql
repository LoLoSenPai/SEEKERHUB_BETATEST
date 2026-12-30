-- CreateEnum
CREATE TYPE "StoreLinkStatus" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED', 'REVOKED');

-- CreateTable
CREATE TABLE "StoreLinkChallenge" (
    "projectId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "appMint" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreLinkChallenge_pkey" PRIMARY KEY ("projectId")
);

-- CreateTable
CREATE TABLE "StoreLink" (
    "projectId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "appMint" TEXT NOT NULL,
    "packageName" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "authority" TEXT NOT NULL,
    "versionCode" INTEGER NOT NULL,
    "status" "StoreLinkStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "revision" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "approvedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreLink_pkey" PRIMARY KEY ("projectId")
);

-- CreateTable
CREATE TABLE "StoreVersion" (
    "projectId" TEXT NOT NULL,
    "versionCode" INTEGER NOT NULL,
    "versionName" TEXT NOT NULL,
    "listingMint" TEXT NOT NULL,
    "apkSha256" TEXT NOT NULL,
    "certificateSha256" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreVersion_pkey" PRIMARY KEY ("projectId","versionCode")
);

-- CreateIndex
CREATE UNIQUE INDEX "StoreLinkChallenge_nonce_key" ON "StoreLinkChallenge"("nonce");

-- CreateIndex
CREATE UNIQUE INDEX "StoreLink_revision_key" ON "StoreLink"("revision");

-- CreateIndex
CREATE INDEX "StoreLink_status_checkedAt_idx" ON "StoreLink"("status", "checkedAt");

-- AddForeignKey
ALTER TABLE "StoreLinkChallenge" ADD CONSTRAINT "StoreLinkChallenge_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AppProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreLink" ADD CONSTRAINT "StoreLink_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AppProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreVersion" ADD CONSTRAINT "StoreVersion_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "StoreLink"("projectId") ON DELETE CASCADE ON UPDATE CASCADE;

-- An unverified claimant cannot reserve a package or mint.
CREATE UNIQUE INDEX "StoreLink_active_appMint" ON "StoreLink" ("appMint") WHERE "status" = 'ACTIVE';
CREATE UNIQUE INDEX "StoreLink_active_packageName" ON "StoreLink" ("packageName") WHERE "status" = 'ACTIVE';
ALTER TABLE "StoreLink" ADD CONSTRAINT "StoreLink_active_review"
    CHECK ("status" <> 'ACTIVE' OR ("approvedAt" IS NOT NULL AND "approvedBy" IS NOT NULL));
ALTER TABLE "StoreVersion" ADD CONSTRAINT "StoreVersion_valid_manifest"
    CHECK ("versionCode" > 0 AND "apkSha256" ~ '^[0-9a-f]{64}$' AND "certificateSha256" ~ '^[0-9a-f]{64}$');
