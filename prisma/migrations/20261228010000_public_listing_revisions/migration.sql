ALTER TYPE "ProjectMediaStatus" ADD VALUE 'RETAINED';

ALTER TABLE "BetaListing" ADD COLUMN "changesRequested" BOOLEAN NOT NULL DEFAULT false;

CREATE TYPE "ListingRevisionStatus" AS ENUM ('PENDING', 'CHANGES_REQUESTED', 'REJECTED');

CREATE TABLE "BetaListingRevision" (
    "listingId" TEXT NOT NULL,
    "status" "ListingRevisionStatus" NOT NULL DEFAULT 'PENDING',
    "name" TEXT NOT NULL,
    "description" TEXT,
    "mediaIds" TEXT[],
    "publisherName" TEXT NOT NULL,
    "category" "BetaCategory" NOT NULL,
    "testingFocus" TEXT NOT NULL,
    "reviewNote" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BetaListingRevision_pkey" PRIMARY KEY ("listingId"),
    CONSTRAINT "BetaListingRevision_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "BetaListing"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "BetaListingRevision_status_updatedAt_idx" ON "BetaListingRevision"("status", "updatedAt");
