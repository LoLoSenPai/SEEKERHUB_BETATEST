-- Existing connections retain their exact scopes and browser approval flow.
ALTER TABLE "AiConnection" ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'LEGACY';
ALTER TABLE "AiAction"
  ADD COLUMN "projectId" TEXT,
  ADD COLUMN "projectName" TEXT,
  ADD COLUMN "uploadSessionId" TEXT,
  ADD COLUMN "dedupeKey" TEXT,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE UNIQUE INDEX "AiAction_uploadSessionId_key" ON "AiAction"("uploadSessionId");
CREATE UNIQUE INDEX "AiAction_dedupeKey_key" ON "AiAction"("dedupeKey");
