import { ResetPasswordForm } from "@/src/components/auth/auth-utility-form";
import { AccountEntry } from "@/src/components/auth/account-entry";
import { buttonVariants } from "@/src/components/ui/button";
import Link from "next/link";
import { getAuthReturnTo } from "@/src/lib/auth-navigation";

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string; intent?: string; returnTo?: string }> }) {
  const params = await searchParams;
  const returnTo = getAuthReturnTo(params);
  const token = typeof params.token === "string" && params.token.trim() ? params.token : null;
  if (!token) {
    return <AccountEntry title="Reset link unavailable" description="This reset link is incomplete or expired. Request a new one to change your password.">
      <Link href={`/forgot-password?returnTo=${encodeURIComponent(returnTo)}`} className={buttonVariants()}>Request a new link</Link>
      <Link href={`/sign-in?method=password&returnTo=${encodeURIComponent(returnTo)}`} className="text-center text-sm font-semibold text-brand hover:underline">Back to sign in</Link>
    </AccountEntry>;
  }
  return <AccountEntry title="Choose a new password" description="Use at least eight characters.">
    <ResetPasswordForm token={token} returnTo={returnTo} />
    <Link href={`/sign-in?method=password&returnTo=${encodeURIComponent(returnTo)}`} className="text-center text-sm font-semibold text-brand hover:underline">Back to sign in</Link>
  </AccountEntry>;
}
