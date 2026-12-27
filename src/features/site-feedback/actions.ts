"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/src/lib/db";
import { requireAdminSession } from "@/src/lib/session";

export async function moderateSiteFeedback(_previous: string, fields: FormData): Promise<string> {
  const admin = await requireAdminSession();
  const id = z.cuid().safeParse(fields.get("id"));
  const action = fields.get("action");
  if (!id.success || (action !== "resolve" && action !== "reopen")) return "Invalid feedback action.";

  const resolve = action === "resolve";
  try {
    const changed = await prisma.$transaction(async tx => {
      const { count } = await tx.siteFeedback.updateMany({
        where: { id: id.data, resolvedAt: resolve ? null : { not: null } },
        data: { resolvedAt: resolve ? new Date() : null },
      });
      if (!count) return false;
      await tx.auditLog.create({
        data: {
          actorUserId: admin.user.id, action: resolve ? "site_feedback.resolved" : "site_feedback.reopened",
          targetType: "SiteFeedback", targetId: id.data,
        },
      });
      return true;
    });
    revalidatePath("/admin/site-feedback");
    return changed ? "" : "This feedback changed. Refresh the list.";
  } catch {
    return "Could not update feedback. Refresh the list and try again.";
  }
}
