import { z } from "zod";
import { accessPolicyInputSchema, releaseInvitationSchema, validateReleaseAudience } from "@/src/lib/validation";

export const publishReleaseInputSchema = z.object({
  changelog: z.string().trim().min(1, "Add release notes before publishing.").max(8_000),
  accessPolicy: accessPolicyInputSchema,
  invitation: releaseInvitationSchema,
  confirmAudienceBroadening: z.boolean().optional(),
  confirmEmptyAudience: z.boolean().optional(),
}).superRefine(validateReleaseAudience);

export type PublishReleaseInput = z.infer<typeof publishReleaseInputSchema>;
