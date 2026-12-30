-- Cached public Store presentation, independent from the builder's beta profile.
ALTER TABLE "StoreLink"
  ADD COLUMN "listingDescription" TEXT,
  ADD COLUMN "listingIcon" TEXT,
  ADD COLUMN "listingBanner" TEXT,
  ADD COLUMN "listingScreenshots" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
