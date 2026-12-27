import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { anonymous, magicLink } from "better-auth/plugins";
import { nextCookies } from "better-auth/next-js";
import { prisma } from "@/src/lib/db";
import { getServerEnv } from "@/src/lib/env";
import { sendTransactionalEmail } from "@/src/lib/email";
import { transferAnonymousAccount } from "@/src/lib/account-linking";
import { hashedAuthRateLimitStorage } from "@/src/lib/auth-rate-limit";
import { solanaWalletAuthPlugin } from "@/src/lib/solana/wallet-auth-plugin";
import { walletEmailPlugin } from "@/src/lib/wallet-email";

const env = getServerEnv();
const vercelDeploymentOrigin = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null;

export const auth = betterAuth({
  appName: "SeekerHub",
  baseURL: env.BETTER_AUTH_URL,
  trustedOrigins: [env.BETTER_AUTH_URL, ...(vercelDeploymentOrigin ? [vercelDeploymentOrigin] : [])],
  secret: env.BETTER_AUTH_SECRET,
  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),
  user: {
    changeEmail: {
      enabled: true,
      updateEmailWithoutVerification: false,
      sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
        await sendTransactionalEmail({
          to: user.email,
          section: "Account",
          subject: "Confirm your email change",
          text: `Confirm that you want to use ${newEmail} for your account. Your linked wallets and beta access will stay the same.`,
          actionLabel: "Confirm email change",
          actionUrl: url,
        });
      },
    },
  },
  emailAndPassword: {
    enabled: true,
    autoSignIn: true,
    requireEmailVerification: true,
    sendResetPassword: async ({ user, url }) => {
      await sendTransactionalEmail({
        to: user.email,
        section: "Account",
        subject: "Reset your password",
        text: "Choose a new password to sign back in. Your current password still works until you change it.",
        actionLabel: "Reset password",
        actionUrl: url,
      });
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      await sendTransactionalEmail({
        to: user.email,
        section: "Account",
        subject: "Verify your email address",
        text: "Confirm this address to finish setting up your account.",
        actionLabel: "Verify email",
        actionUrl: url,
      });
    },
  },
  rateLimit: {
    enabled: true,
    customStorage: hashedAuthRateLimitStorage,
    window: 15 * 60,
    max: 100,
    customRules: {
      "/sign-in/email": { window: 15 * 60, max: 5 },
      "/sign-up/email": { window: 15 * 60, max: 5 },
      "/request-password-reset": { window: 15 * 60, max: 5 },
      "/send-verification-email": { window: 15 * 60, max: 5 },
      "/change-email": { window: 15 * 60, max: 5 },
      "/email-otp/request-email-change": { window: 15 * 60, max: 5 },
      "/email-otp/change-email": { window: 15 * 60, max: 5 },
    },
  },
  plugins: [
    anonymous({
      emailDomainName: "seekerhub.local",
      onLinkAccount: async ({ anonymousUser, newUser }) => {
        await transferAnonymousAccount(anonymousUser.user.id, newUser.user.id);
      },
    }),
    magicLink({
      expiresIn: 15 * 60,
      rateLimit: { window: 15 * 60, max: 5 },
      sendMagicLink: async ({ email, url }) => {
        await sendTransactionalEmail({
          to: email,
          section: "Account",
          subject: "Your sign-in link",
          text: "This link expires in 15 minutes. To keep your guest access, open it in the browser you used to request it.",
          actionLabel: "Sign in",
          actionUrl: url,
        });
      },
    }),
    solanaWalletAuthPlugin(),
    walletEmailPlugin(),
    nextCookies(),
  ],
});
