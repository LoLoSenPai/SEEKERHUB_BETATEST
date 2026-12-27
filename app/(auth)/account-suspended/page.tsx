import Link from "next/link";
import { AccountEntry } from "@/src/components/auth/account-entry";
import { buttonVariants } from "@/src/components/ui/button";

export default function AccountSuspendedPage() {
  return <AccountEntry title="Publishing suspended" description="You cannot publish or manage this workspace. You can still test builds where you have access.">
    <Link href="/tester" className={buttonVariants()}>My betas</Link>
    <Link href="/abuse" className="text-center text-sm font-semibold text-brand hover:underline">Contact SeekerHub support</Link>
  </AccountEntry>;
}
