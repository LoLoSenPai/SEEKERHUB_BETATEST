import Link from "next/link";
import { Bell } from "lucide-react";
import { prisma } from "@/src/lib/db";

export function ReplyNotice({ count, href }: { count: number; href: string }) {
  if (!count) return null;
  return (
    <Link href={href} className="mb-5 flex items-center gap-3 rounded-2xl border border-brand/25 bg-brand-soft p-4 text-sm font-semibold text-brand underline underline-offset-4">
      <Bell className="size-5 shrink-0" aria-hidden="true" />
      {count === 1 ? "1 unread builder update" : count + " unread builder updates"}
    </Link>
  );
}

// Pass the complete result of getAccessibleReleasesForUser, not just the latest builds.
export async function FeedbackNotice({ userId, releases }: { userId: string; releases: readonly { id: string }[] }) {
  if (!releases.length) return null;
  const count = await prisma.feedbackReport.count({
    where: { userId, releaseId: { in: releases.map(({ id }) => id) }, repliedAt: { not: null },
      OR: [{ replyReadAt: null }, { replyReadAt: { lt: prisma.feedbackReport.fields.repliedAt } }] },
  });
  return <ReplyNotice count={count} href="/tester/feedback" />;
}
