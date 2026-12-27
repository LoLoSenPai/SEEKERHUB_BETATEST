import Link from "next/link";
import { VerificationResendForm } from "@/src/components/auth/auth-utility-form";
import { AccountEntry } from "@/src/components/auth/account-entry";
import { getAuthReturnTo } from "@/src/lib/auth-navigation";

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<{ email?: string; intent?: string; returnTo?: string }> }) {
  const params = await searchParams;
  const returnTo = getAuthReturnTo(params);
  return <AccountEntry title="Check your inbox" description="Open the verification link to confirm your email. If it has not arrived, check spam or resend it below.">
    <VerificationResendForm initialEmail={typeof params.email === "string" ? params.email : undefined} returnTo={returnTo} />
    <Link href={`/sign-in?returnTo=${encodeURIComponent(returnTo)}`} className="text-center text-sm font-semibold text-brand hover:underline">Back to sign in</Link>
  </AccountEntry>;
}
