CREATE TABLE "AiConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "projectId" TEXT,
    "name" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "scopes" TEXT[] NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    CONSTRAINT "AiConnection_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AiConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    -- Deleting a project must never turn a scoped token into an account-wide one.
    CONSTRAINT "AiConnection_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AppProject"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "AiConnection_tokenHash_key" ON "AiConnection"("tokenHash");
CREATE INDEX "AiConnection_userId_expiresAt_idx" ON "AiConnection"("userId", "expiresAt");
CREATE INDEX "AiConnection_projectId_idx" ON "AiConnection"("projectId");

CREATE TABLE "AiAction" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "resultPath" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AiAction_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AiAction_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "AiConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AiAction_connectionId_createdAt_idx" ON "AiAction"("connectionId", "createdAt");
CREATE INDEX "AiAction_expiresAt_idx" ON "AiAction"("expiresAt");
