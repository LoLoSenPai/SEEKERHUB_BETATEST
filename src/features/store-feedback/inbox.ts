import { Prisma, type FeedbackAuthor, type FeedbackStatus } from "@prisma/client";
import type { LivePage } from "./live-types";

type Activity = { status: FeedbackStatus; lastAuthor: FeedbackAuthor; unreadAt: Date | null };
const finished: FeedbackStatus[] = ["FIXED", "CLOSED"];

function otherParty(publisher: boolean): FeedbackAuthor {
  return publisher ? "TESTER" : "BUILDER";
}

// Each thread has just two parties. Speaking takes the turn, but reading
// doesn't: a negative retest still needs a reply after the publisher sees it.
export function threadActivity(row: Activity, publisher: boolean) {
  const incoming = row.lastAuthor === otherParty(publisher);
  return {
    unread: incoming && row.unreadAt !== null,
    needsReply: !finished.includes(row.status) && (incoming || (!publisher && row.status === "READY_TO_RETEST")),
  };
}

export function inboxFilters(publisher: boolean): Record<NonNullable<LivePage["inbox"]>, Prisma.StoreThreadWhereInput> {
  const lastAuthor = otherParty(publisher);
  const turn = { lastAuthor, status: { notIn: finished } };
  return {
    unread: { lastAuthor, unreadAt: { not: null } },
    needsReply: publisher ? turn : { OR: [turn, { status: "READY_TO_RETEST" }] },
    retests: { status: "READY_TO_RETEST" },
  };
}

export function activityCounts(publisher: boolean) {
  const incoming = Prisma.sql`t."lastAuthor" = ${otherParty(publisher)}::"FeedbackAuthor"`;
  const turn = publisher ? incoming : Prisma.sql`(${incoming} OR t.status = 'READY_TO_RETEST')`;
  return Prisma.sql`
    COUNT(*) FILTER (WHERE ${incoming} AND t."unreadAt" IS NOT NULL)::int AS unread,
    COUNT(*) FILTER (WHERE ${turn} AND t.status NOT IN ('FIXED', 'CLOSED'))::int AS "needsReply"`;
}
