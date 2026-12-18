ALTER TYPE "FeedbackSeverity" ADD VALUE 'NONE';

CREATE TYPE "FeedbackType" AS ENUM ('BUG', 'IDEA', 'INSTALLATION', 'GENERAL');
CREATE TYPE "FeedbackSentiment" AS ENUM ('POSITIVE', 'NEUTRAL', 'NEGATIVE');
CREATE TYPE "FeedbackStatus" AS ENUM ('NEW', 'IN_PROGRESS', 'READY_TO_RETEST', 'FIXED', 'CLOSED');

ALTER TABLE "FeedbackReport"
    ADD COLUMN "type" "FeedbackType" NOT NULL DEFAULT 'GENERAL',
    ADD COLUMN "sentiment" "FeedbackSentiment",
    ADD COLUMN "status" "FeedbackStatus" NOT NULL DEFAULT 'NEW',
    ADD COLUMN "builderReply" TEXT,
    ADD COLUMN "targetVersion" TEXT,
    ADD COLUMN "repliedAt" TIMESTAMP(3),
    ADD COLUMN "replyReadAt" TIMESTAMP(3);
