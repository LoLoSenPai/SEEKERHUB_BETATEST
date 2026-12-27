BEGIN;

-- NULL means unknown, not confirmation of a production signing key.
ALTER TABLE "BuildAsset" ADD COLUMN "androidDebugCertificate" BOOLEAN;
CREATE INDEX "NotificationJob_kind_subjectId_completedAt_createdAt_idx"
    ON "NotificationJob"("kind", "subjectId", "completedAt", "createdAt");

COMMIT;
