import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { publishRelease } from "@/src/features/releases/publish";
import { scheduleNotifications } from "@/src/features/notifications/queue";
import { reconcilePendingInviteGrants } from "@/src/lib/invite-access";
import { prisma } from "@/src/lib/db";
import { logger } from "@/src/lib/logger";

import type { PublishReleaseInput } from "./publish-input";

export async function publishFromDashboard(userId: string, releaseId: string, input: PublishReleaseInput,
  reviewed?: Parameters<typeof publishRelease>[3]) {
  const result = await publishRelease(userId, releaseId, input, reviewed);
  const { release, alreadyPublished } = result;
  if (!alreadyPublished && input.invitation.beta?.mode === "PUBLIC") scheduleNotifications();
  const path = `/builder/apps/${release.project.slug}`;
  // Reusing existing places must not allocate pending claims or enroll testers in groups.
  if (!alreadyPublished && !input.invitation.beta && input.invitation.scope !== "existing") {
    // Publication has committed. Invitation retries must not turn its response into an error.
    after(async () => {
      try {
        const pending = await prisma.inviteClaim.findMany({
          where: { grantedAt: null, revokedAt: null, inviteLink: { projectId: release.projectId, revokedAt: null } },
          distinct: ["userId"], select: { userId: true }, take: 100,
        });
        const deadline = Date.now() + 40_000;
        for (const user of pending) {
          if (Date.now() >= deadline) break;
          await reconcilePendingInviteGrants(user.userId, release.projectId);
        }
        // Remaining users can explicitly retry their invitation; reads never allocate seats.
        if (pending.length === 100 || Date.now() >= deadline) logger.warn("invite.post_publish_reconciliation_bounded", { projectId: release.projectId });
      } catch (error) {
        logger.error("invite.post_publish_reconciliation_failed", { projectId: release.projectId, error });
      }
    });
  }
  revalidatePath(path);
  revalidatePath(`${path}/releases/${releaseId}`);
  revalidatePath(`${path}/invites`);
  return { path, inviteId: result.inviteId };
}
