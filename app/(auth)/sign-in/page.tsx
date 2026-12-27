import { AccountEntry } from "@/src/components/auth/account-entry";
import { PublishingLimits } from "@/src/components/brand/publishing-limits";
import { redirect } from "next/navigation";
import { EmailAuthForm } from "@/src/components/auth/email-auth-form";
import { SignInWallet } from "@/src/components/auth/sign-in-wallet";
import { authHeading, getAuthReturnTo, getEmailAuthMethod } from "@/src/lib/auth-navigation";
import { getSession } from "@/src/lib/session";

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ intent?: string; returnTo?: string; method?: string; email?: string }>;
}) {
  const params = await searchParams;
  const returnTo = getAuthReturnTo(params);
  const session = await getSession();
  if (session && !session.user.isAnonymous) redirect(returnTo);

  return <AccountEntry title={authHeading(returnTo)}>
    {/^\/builder(?:[/?#]|$)/.test(returnTo) && <PublishingLimits />}
    <EmailAuthForm publicEntry mode="sign-in" returnTo={returnTo}
      initialEmail={typeof params.email === "string" ? params.email : undefined}
      defaultMethod={getEmailAuthMethod("sign-in", params.method)} />
    <SignInWallet returnTo={returnTo} />
  </AccountEntry>;
}
