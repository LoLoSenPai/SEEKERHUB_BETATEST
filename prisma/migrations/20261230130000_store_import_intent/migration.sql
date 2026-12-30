-- CreateTable
CREATE TABLE "StoreImportIntent" (
    "sessionId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "appMint" TEXT NOT NULL,
    "packageName" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreImportIntent_pkey" PRIMARY KEY ("sessionId")
);

-- CreateIndex
CREATE UNIQUE INDEX "StoreImportIntent_nonce_key" ON "StoreImportIntent"("nonce");

-- AddForeignKey
ALTER TABLE "StoreImportIntent" ADD CONSTRAINT "StoreImportIntent_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
