import Link from "next/link";
import { BrandIcon } from "@/src/components/brand/brand-icon";
import { ThemeToggle } from "@/src/components/theme/theme-toggle";
import { canReply } from "@/src/features/site-feedback/contact";
import { SiteFeedbackForm } from "@/src/features/site-feedback/form";
import { requireOptionalSession } from "@/src/lib/session";

export const metadata = { title: "Website feedback | SeekerHub" };

export default async function ContactPage() {
  const session = await requireOptionalSession();
  return <div className="mx-auto max-w-2xl px-5 pb-10 sm:px-8">
    <header className="flex items-center justify-between gap-4 border-b border-border py-5">
      <Link href="/" className="brand-lockup"><BrandIcon size={42} />SeekerHub</Link>
      <ThemeToggle />
    </header>
    <main className="py-7 sm:py-10">
      <h1 className="text-3xl font-extrabold tracking-tight sm:text-5xl">Website feedback</h1>
      <p className="mt-3 leading-6 text-muted-foreground">Tell the SeekerHub team what went wrong or what would make the site better.</p>
      <aside className="my-5 rounded-xl border-l-2 border-brand bg-brand-soft px-4 py-3 text-sm leading-6">
        Testing an APK? Open <Link href="/tester" className="font-bold text-brand underline underline-offset-4">My betas</Link>, choose the build and select Feedback to reach its publisher.{" "}
        <Link href="/abuse" className="font-bold text-brand underline underline-offset-4">Report abuse or an unsafe app</Link>
      </aside>
      <SiteFeedbackForm signedIn={Boolean(session)} allowReply={canReply(session?.user)} />
    </main>
    <nav aria-label="About SeekerHub" className="flex gap-6 border-t border-border pt-5 text-sm font-semibold underline">
      <Link href="/">Home</Link><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link>
    </nav>
  </div>;
}
