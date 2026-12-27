import { AccountEntry } from "@/src/components/auth/account-entry";
import { redirect } from "next/navigation";
import { EmailAuthForm } from "@/src/components/auth/email-auth-form";
import { SignInWallet } from "@/src/components/auth/sign-in-wallet";
import { authHeading, getAuthReturnTo, getEmailAuthMethod } from "@/src/lib/auth-navigation";
import { getSession } from "@/src/lib/session";

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ intent?: string; returnTo?: string; method?: string }>;
}) {
  const params = await searchParams;
  const returnTo = getAuthReturnTo(params);
  const session = await getSession();
  if (session && !session.user.isAnonymous) redirect(returnTo);

  return <AccountEntry title={authHeading(returnTo)}>
    <EmailAuthForm mode="sign-in" returnTo={returnTo} defaultMethod={getEmailAuthMethod("sign-in", params.method)} />
    <SignInWallet returnTo={returnTo} />
  </AccountEntry>;
}
