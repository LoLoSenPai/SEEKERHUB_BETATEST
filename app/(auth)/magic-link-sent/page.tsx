import Link from "next/link";
import { AccountEntry } from "@/src/components/auth/account-entry";
import { buttonVariants } from "@/src/components/ui/button";
import { getAuthReturnTo } from "@/src/lib/auth-navigation";

export default async function MagicLinkSentPage({ searchParams }: { searchParams: Promise<{ email?: string; intent?: string; returnTo?: string }> }) {
  const params = await searchParams;
  const returnTo = getAuthReturnTo(params);
  const email = typeof params.email === "string" ? params.email : "";
  const signIn = `/sign-in?returnTo=${encodeURIComponent(returnTo)}`;
  return <AccountEntry title="Check your email">
    <p className="text-sm leading-6 text-muted-foreground">
      Open the sign-in link sent to <strong className="text-foreground [overflow-wrap:anywhere]">{email || "your email"}</strong> in this browser to keep guest access.
    </p>
    <p className="text-sm text-muted-foreground">No email? Check spam first, then request another link.</p>
    <Link href={returnTo} prefetch={false} className={buttonVariants()}>Continue to SeekerHub</Link>
    <div className="flex flex-wrap justify-around gap-3 text-sm font-semibold text-brand">
      {email && <Link href={`${signIn}&email=${encodeURIComponent(email)}`} className="hover:underline">Request another link</Link>}
      <Link href={signIn} className="hover:underline">{email ? "Use a different email" : "Request another link"}</Link>
    </div>
  </AccountEntry>;
}
