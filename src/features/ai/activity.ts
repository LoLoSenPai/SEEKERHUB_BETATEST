import { prisma } from "@/src/lib/db";
import { logger } from "@/src/lib/logger";
import type { Grant } from "./connections";

// Only store the tool name and project. Never log feedback, tokens, file contents or signed links.
export async function recordCall(grant: Grant, tool: string, input: unknown, success: boolean, read = false) {
  try {
    const requested = input && typeof input === "object" && "projectId" in input ? input.projectId : null;
    const projectId = grant.projectId ?? (typeof requested === "string" && requested.length <= 128 ? requested : null);
    const project = projectId ? await prisma.appProject.findFirst({
      where: { id: projectId, ownerId: grant.userId }, select: { name: true },
    }) : null;
    const now = new Date();
    const data = {
      tool, connectionId: grant.id, projectId, projectName: project?.name, payload: {},
      fingerprint: "", expiresAt: now, status: success ? "COMPLETED" : "FAILED",
    };
    if (read) {
      // Group repeated reads by tool, app and ten-minute window.
      const dedupeKey = ["read", grant.id, projectId, tool, Math.floor(now.getTime() / 600_000)].join(":");
      await prisma.aiAction.upsert({ where: { dedupeKey }, create: { ...data, dedupeKey }, update: { updatedAt: now } });
    } else await prisma.aiAction.create({ data });
  } catch {
    // Don't report a failed upload or encourage a duplicate after it has already committed.
    logger.warn("ai.activity_unavailable");
  }
}
