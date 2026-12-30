BEGIN;
-- Keep public URLs stable. A link-only URL must not be derivable from a former public listing.
ALTER TABLE "StoreLink"
  ADD COLUMN "unlistedId" UUID,
  ADD CONSTRAINT "StoreLink_unlisted_active" CHECK ("unlistedId" IS NULL OR
    (NOT "isPublic" AND "status" = 'ACTIVE' AND "unlistedId" <> "liveId"));
CREATE UNIQUE INDEX "StoreLink_unlistedId_key" ON "StoreLink"("unlistedId");

CREATE TABLE "StoreInvite" (
  "id" UUID PRIMARY KEY,
  "projectId" TEXT NOT NULL REFERENCES "StoreLink"("projectId") ON DELETE CASCADE ON UPDATE CASCADE,
  "label" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "claimedAt" TIMESTAMP(3),
  "claimedBy" TEXT REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "StoreInvite_claim" CHECK (("claimedAt" IS NULL) = ("claimedBy" IS NULL))
);
CREATE UNIQUE INDEX "StoreInvite_tokenHash_key" ON "StoreInvite"("tokenHash");
CREATE UNIQUE INDEX "StoreInvite_projectId_claimedBy_key" ON "StoreInvite"("projectId", "claimedBy");
CREATE INDEX "StoreInvite_claimedBy_idx" ON "StoreInvite"("claimedBy");
COMMIT;
