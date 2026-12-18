import { AccountEntry } from "@/src/components/auth/account-entry";
import { redirect } from "next/navigation";
import { EmailAuthForm } from "@/src/components/auth/email-auth-form";
import { getAuthReturnTo } from "@/src/lib/auth-navigation";
import { getSession } from "@/src/lib/session";

export default async function SignUpPage({ searchParams }: { searchParams: Promise<{ intent?: string; returnTo?: string }> }) {
  const params = await searchParams;
  const returnTo = getAuthReturnTo(params);
  const session = await getSession();
  if (session && !session.user.isAnonymous) redirect(returnTo);

  return <AccountEntry title="Create your SeekerHub account">
    <EmailAuthForm mode="sign-up" returnTo={returnTo} />
  </AccountEntry>;
}
