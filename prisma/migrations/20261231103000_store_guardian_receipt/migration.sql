-- Receipt for the last independently checked Store version, not for a newer proposal.
ALTER TABLE "StoreLink"
    ADD COLUMN "guardianAccount" TEXT,
    ADD COLUMN "guardianManifestHash" TEXT,
    ADD CONSTRAINT "StoreLink_guardian_receipt" CHECK (
      ("guardianAccount" IS NULL AND "guardianManifestHash" IS NULL) OR
      ("guardianAccount" IS NOT NULL AND "guardianManifestHash" IS NOT NULL AND
       "guardianAccount" ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' AND
       "guardianManifestHash" ~ '^[0-9a-f]{64}$' AND "verifiedListing")
    );
