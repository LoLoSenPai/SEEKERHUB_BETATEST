import "server-only";
import { z } from "zod";
import { feedbackUpdateSchema, updateFeedback } from "@/src/features/feedback/update-feedback";
import { createInvite } from "@/src/features/invites/create-invite";
import { createProject, updateProjectProfile } from "@/src/features/projects/profile-mutations";
import { AppError } from "@/src/lib/errors";
import { inviteInputSchema, projectInputSchema, releaseInvitationSchema } from "@/src/lib/validation";

const projectId = inviteInputSchema.shape.projectId;
const releaseId = z.string().cuid();
const expectedUpdatedAt = z.iso.datetime({ offset: true }).optional();
const profile = projectInputSchema.strict().extend({
  name: z.string().trim().pipe(projectInputSchema.shape.name),
  description: z.string().trim().pipe(projectInputSchema.shape.description.nonoptional()).optional(),
});
const listing = profile.extend({ projectId, description: profile.shape.description.unwrap(), expectedUpdatedAt });
const invite = z.strictObject({
  projectId, releaseId, expectedUpdatedAt,
  label: z.string().trim().pipe(inviteInputSchema.shape.label),
  maxUses: releaseInvitationSchema.shape.maxUses.unwrap().unwrap().optional(),
  expiresAt: z.iso.datetime({ offset: true }).optional(),
});
const reply = z.strictObject({
  projectId, feedbackId: z.string().cuid(), expectedUpdatedAt,
  message: feedbackUpdateSchema.shape.builderReply.unwrap(),
});
const retest = reply.extend({
  releaseId, includeInvite: z.boolean().optional(),
  expectedTargetVersionCode: feedbackUpdateSchema.shape.targetVersionCode,
});

export const proposalSchemas = {
  create_app: profile,
  update_listing: listing.omit({ expectedUpdatedAt: true }),
  create_invite: invite.omit({ expectedUpdatedAt: true }),
  reply_feedback: reply.omit({ expectedUpdatedAt: true }),
  request_retest: retest.omit({ expectedUpdatedAt: true, expectedTargetVersionCode: true }),
};

// Browser reviews and direct actions both use the same validated builder operations.
export async function executeAction(
  tool: string, input: unknown, userId: string, request: Request,
): Promise<{ url: string }> {
  if (!userId) throw new AppError("A builder session is required.", 401, "UNAUTHORIZED");
  try {
    switch (tool) {
      case "create_app": {
        const project = await createProject(userId, profile.parse(input));
        return { url: `/builder/apps/${encodeURIComponent(project.slug)}` };
      }
      case "update_listing": {
        const data = listing.parse(input);
        const slug = await updateProjectProfile(userId, data.projectId, data, data.expectedUpdatedAt);
        return { url: `/builder/apps/${encodeURIComponent(slug)}/profile` };
      }
      case "create_invite": {
        const data = invite.parse(input);
        const created = await createInvite(userId, data, { singleRelease: true, expectedUpdatedAt: data.expectedUpdatedAt });
        const query = new URLSearchParams({ created: created.id, releaseId: data.releaseId });
        return { url: `/builder/apps/${encodeURIComponent(created.slug)}/invites?${query}` };
      }
      case "reply_feedback":
      case "request_retest": {
        const target = tool === "request_retest" ? retest.parse(input) : null;
        const data = target ?? reply.parse(input);
        const release = await updateFeedback(request, userId, data.feedbackId, {
          projectId: data.projectId, builderReply: data.message, updatedAt: data.expectedUpdatedAt,
          targetReleaseId: target?.releaseId, targetVersionCode: target?.expectedTargetVersionCode,
          offerInvite: target?.includeInvite,
        });
        return { url: `/builder/feedback?app=${encodeURIComponent(release.project.slug)}#${data.feedbackId}` };
      }
      default:
        throw new AppError("Unsupported action.", 400, "UNKNOWN_ACTION");
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof z.ZodError) throw new AppError("Invalid action input.", 400, "VALIDATION_ERROR");
    throw new AppError("Unable to execute this action.", 500, "INTERNAL_ERROR");
  }
}
