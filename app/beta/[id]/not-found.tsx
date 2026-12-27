import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { BrandIcon } from "@/src/components/brand/brand-icon";
import { buttonVariants } from "@/src/components/ui/button";
import { openBetasEnabled } from "@/src/features/betas/policy";

export default function UnavailableBeta() {
  return <main className="mx-auto flex min-h-[75svh] max-w-xl flex-col items-start justify-center gap-6 px-5 py-12">
    <Link href="/" className="brand-lockup"><BrandIcon size={42} />SeekerHub</Link>
    <h1 className="text-4xl font-bold tracking-tight">This beta is unavailable.</h1>
    <p className="text-lg text-muted-foreground">Check the link with the publisher. If you’ve already joined a test, you can find your available builds in My betas.</p>
    <div className="flex flex-wrap items-center gap-5">
      <Link href="/tester" className={buttonVariants()}>My betas <ArrowRight aria-hidden="true" /></Link>
      {openBetasEnabled() && <Link href="/explore" className="font-bold text-brand underline underline-offset-4">Explore betas</Link>}
    </div>
  </main>;
}
