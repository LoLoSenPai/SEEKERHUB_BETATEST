import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { emailOTP } from "better-auth/plugins";
import { prisma } from "./db";
import { sendTransactionalEmail } from "./email";
import { needsAccountEmail } from "./workspace";

// The ordinary change-email link preserves an unverified source's status.
// Only expose the two account-bound OTP endpoints, not an extra sign-in method.
export function walletEmailPlugin() {
  const { requestEmailChangeEmailOTP, changeEmailEmailOTP } = emailOTP({
    changeEmail: { enabled: true },
    storeOTP: "hashed",
    expiresIn: 600,
    allowedAttempts: 5,
    async sendVerificationOTP({ email, otp }) {
      await sendTransactionalEmail({
        to: email,
        section: "Account",
        subject: "Your email verification code",
        text: "Enter this code in the browser where you signed in with your wallet. It expires in 10 minutes.",
        footer: "Never share this code. If you didn't request it, you can ignore this email.",
        code: otp,
      });
    },
  }).endpoints;

  return {
    id: "wallet-email",
    endpoints: { requestEmailChangeEmailOTP, changeEmailEmailOTP },
    hooks: { before: [{
      matcher: ctx => ctx.path === requestEmailChangeEmailOTP.path || ctx.path === changeEmailEmailOTP.path,
      handler: createAuthMiddleware(async ctx => {
        const session = await getSessionFromCtx(ctx, { disableCookieCache: true });
        const user = session?.user;
        if (!user || user.emailVerified || !user.email.startsWith("wallet-") || !needsAccountEmail(user.email)
          || ("isAnonymous" in user && user.isAnonymous) || typeof ctx.body?.newEmail !== "string"
          || needsAccountEmail(ctx.body.newEmail.trim())
          || !await prisma.wallet.findFirst({ where: { userId: user.id }, select: { id: true } })) {
          throw new APIError("FORBIDDEN", { message: "Use a wallet account without a verified email." });
        }
      }),
    }] },
  } satisfies BetterAuthPlugin;
}
