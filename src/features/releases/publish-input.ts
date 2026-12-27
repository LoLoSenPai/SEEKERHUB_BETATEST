import { z } from "zod";
import { accessPolicyInputSchema, releaseInvitationSchema } from "@/src/lib/validation";

export const publishReleaseInputSchema = z.object({
  changelog: z.string().trim().min(1, "Add release notes before publishing.").max(8_000),
  accessPolicy: accessPolicyInputSchema,
  invitation: releaseInvitationSchema,
  confirmAudienceBroadening: z.boolean().optional(),
  confirmEmptyAudience: z.boolean().optional(),
}).superRefine((input, ctx) => {
  if (input.invitation.scope === "existing" && !input.accessPolicy.requireInviteAcceptance) {
    ctx.addIssue({ code: "custom", path: ["invitation"], message: "Existing app-wide access requires an invitation." });
  }
  if (!input.accessPolicy.requireInviteAcceptance && !input.accessPolicy.walletAllowlist.length) {
    ctx.addIssue({ code: "custom", path: ["accessPolicy", "walletAllowlist"], message: "Choose an invite link or add at least one allowed wallet." });
  }
});

export type PublishReleaseInput = z.infer<typeof publishReleaseInputSchema>;
