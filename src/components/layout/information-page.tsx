import Link from "next/link";
import { BrandIcon } from "@/src/components/brand/brand-icon";
import { ThemeToggle } from "@/src/components/theme/theme-toggle";
import { getServerEnv } from "@/src/lib/env";

export function InformationPage({ title, summary, children, contact }: {
  title: string; summary: string; children: React.ReactNode; contact: string;
}) {
  const address = getServerEnv().EMAIL_REPLY_TO;
  return <div className="mx-auto max-w-3xl px-5 pb-12 sm:px-8">
    <header className="flex items-center justify-between gap-4 border-b border-border py-5">
      <Link href="/" className="brand-lockup"><BrandIcon size={42} />SeekerHub</Link>
      <ThemeToggle />
    </header>
    <main className="py-9 sm:py-14">
      <div className="mb-3 flex items-center gap-2 text-sm font-bold text-brand"><span className="brand-sun" aria-hidden="true" />Private Android betas</div>
      <h1 className="break-words text-4xl font-extrabold tracking-tight sm:text-6xl">{title}</h1>
      <p className="mt-4 text-lg leading-7">{summary}</p>
      <div className="mt-7 space-y-3 leading-7 text-muted-foreground [&_h2]:pt-3 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-foreground">
        {children}
      </div>
      <div className="mt-8 rounded-2xl bg-brand-soft p-5 leading-6">
        <h2 className="font-bold">{contact}</h2>
        {address ? <a href={`mailto:${address}?subject=${encodeURIComponent("SeekerHub: " + title)}`}
          className="inline-block break-all py-2 font-semibold text-brand underline">{address}</a>
          : <p>Contact the person who sent your invitation. Support email is not configured.</p>}
      </div>
    </main>
    <nav aria-label="More about SeekerHub" className="flex flex-wrap gap-5 border-t border-border pt-5 text-sm font-semibold underline">
      <Link href="/">Home</Link><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/abuse">Report abuse</Link>
    </nav>
  </div>;
}
