import { Resend } from "resend";
import { getServerEnv } from "@/src/lib/env";
import { renderEmail, type EmailInput } from "./email-template";

export async function sendTransactionalEmail(input: EmailInput) {
  const env = getServerEnv();

  if (env.RESEND_API_KEY === "re_local_disabled" || env.RESEND_API_KEY === "re_ci_only") {
    if (["localhost", "127.0.0.1", "[::1]"].includes(new URL(env.BETTER_AUTH_URL).hostname)) return;
    throw new Error("Local email settings cannot be used on a deployed site.");
  }
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("RESEND_API_KEY and EMAIL_FROM must be configured in production.");
    }
    if (!input.notification) console.info(`[email:development] ${input.subject}: ${input.actionUrl ?? input.code}`);
    return;
  }

  const resend = new Resend(env.RESEND_API_KEY);
  const result = await resend.emails.send({
    from: env.EMAIL_FROM,
    to: input.to,
    replyTo: env.EMAIL_REPLY_TO,
    ...renderEmail(input, env.BETTER_AUTH_URL),
  }, input.notification ? { idempotencyKey: input.notification.key } : undefined);

  if (result.error) throw new Error("Email delivery failed.");
}
