BEGIN;

-- CreateTable
CREATE TABLE "BetaPackage" (
    "packageName" TEXT NOT NULL,
    "signerSha256" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BetaPackage_pkey" PRIMARY KEY ("packageName")
);

ALTER TABLE "BetaPackage" ADD CONSTRAINT "BetaPackage_certificate_digest" CHECK ("signerSha256" ~ '^[0-9a-f]{64}$');

COMMIT;
