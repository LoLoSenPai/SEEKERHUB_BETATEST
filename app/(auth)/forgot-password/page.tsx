import Link from "next/link";
import { ForgotPasswordForm } from "@/src/components/auth/auth-utility-form";
import { AccountEntry } from "@/src/components/auth/account-entry";
import { getAuthReturnTo } from "@/src/lib/auth-navigation";

export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<{ intent?: string; returnTo?: string }> }) {
  const returnTo = getAuthReturnTo(await searchParams);
  return <AccountEntry title="Reset password">
    <ForgotPasswordForm returnTo={returnTo} />
    <Link href={`/sign-in?method=password&returnTo=${encodeURIComponent(returnTo)}`} className="text-center text-sm font-semibold text-brand hover:underline">Back to sign in</Link>
  </AccountEntry>;
}
