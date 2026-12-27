import Link from "next/link";
import { BrandIcon } from "@/src/components/brand/brand-icon";
import { ThemeToggle } from "@/src/components/theme/theme-toggle";

export function AccountEntry({ title, children, description }: { title: string; children: React.ReactNode; description?: string }) {
  return <main className="account-entry min-h-screen bg-panel px-4 pb-8">
    <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 py-4">
      <Link href="/" className="brand-lockup"><BrandIcon size={48} />SeekerHub</Link>
      <ThemeToggle />
    </header>
    <div className="mx-auto mt-4 flex max-w-md flex-col gap-1">
      <div className="order-1 w-full max-w-lg grid gap-4">
        <h1 className="text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">{title}</h1>
        {description && <p className="text-sm leading-6 text-muted-foreground">{description}</p>}
        {children}
      </div>
      <p className="order-2 mt-4 text-center text-xs leading-5 text-muted-foreground">
        <span className="mt-2 flex justify-center gap-5">
          <Link className="underline" href="/privacy">Privacy</Link>
          <Link className="underline" href="/terms">Terms</Link>
        </span>
      </p>
    </div>
  </main>;
}
