import { z } from "zod";

export const reportReasons = {
  UNSAFE: "Suspicious or harmful APK",
  IMPERSONATION: "Impersonation or misleading listing",
  SCAM: "Scam or wallet risk",
  CONTENT: "Inappropriate content",
  OTHER: "Something else",
} as const;

export const betaReportInput = z.strictObject({
  reason: z.enum(["UNSAFE", "IMPERSONATION", "SCAM", "CONTENT", "OTHER"]),
  details: z.string().trim().min(10).max(1500),
});
