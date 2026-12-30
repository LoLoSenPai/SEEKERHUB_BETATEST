ALTER TABLE "StoreThread"
  ADD COLUMN "lastAuthor" "FeedbackAuthor" NOT NULL DEFAULT 'TESTER',
  ADD COLUMN "unreadAt" TIMESTAMP(3),
  ADD COLUMN "notifyByEmail" BOOLEAN NOT NULL DEFAULT false;

-- A report starts with the tester. Recover the turn for existing replies,
-- without marking old conversations unread or subscribing anyone to email.
UPDATE "StoreThread" AS t
SET "lastAuthor" = m.author
FROM (
  SELECT DISTINCT ON ("threadId") "threadId", author
  FROM "StoreMessage"
  ORDER BY "threadId", "createdAt" DESC, id DESC
) AS m
WHERE m."threadId" = t.id AND m.author = 'BUILDER';
