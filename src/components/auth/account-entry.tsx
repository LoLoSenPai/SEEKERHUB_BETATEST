import Link from "next/link";
import { BrandIcon } from "@/src/components/brand/brand-icon";
import { ThemeToggle } from "@/src/components/theme/theme-toggle";

export function AccountEntry({ title, children }: { title: string; children: React.ReactNode }) {
  return <main className="account-entry min-h-screen bg-panel px-4 pb-8">
    <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 py-4">
      <Link href="/" className="brand-lockup"><BrandIcon size={48} />SeekerHub</Link>
      <ThemeToggle />
    </header>
    <div className="mx-auto mt-4 flex max-w-md flex-col gap-1">
      <div className="order-1 w-full max-w-lg">
        <h1 className="mb-5 flex items-center gap-3 text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl"><span aria-hidden="true" className="brand-sun shrink-0" />{title}</h1>
        {children}
      </div>
      <p className="order-2 mt-4 text-center text-xs leading-5 text-muted-foreground">
        One account for publishing and testing. Private apps still require access.
        <span className="mt-2 flex justify-center gap-5">
          <Link className="underline" href="/privacy">Privacy</Link>
          <Link className="underline" href="/terms">Terms</Link>
        </span>
      </p>
    </div>
  </main>;
}
