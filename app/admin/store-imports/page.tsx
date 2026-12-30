import { isAddress } from "@solana/kit";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ThemeToggle } from "@/src/components/theme/theme-toggle";
import { buttonVariants } from "@/src/components/ui/button";
import { pendingStoreImports } from "@/src/features/store-feedback/admin";
import { ReviewActions, ReviewQueue } from "@/src/features/store-feedback/admin-review";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { requireAdminSession } from "@/src/lib/session";

export const metadata = { title: "Store imports | SeekerHub Admin", robots: { index: false } };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0">
    <dt className="mb-1 text-xs font-semibold text-muted-foreground">{label}</dt>
    <dd className="font-mono text-sm">{children}</dd>
  </div>;
}

function Address({ label, value }: { label: string; value: string }) {
  return <Fact label={label}>
    {isAddress(value) ? (
      <a href={`https://explorer.solana.com/address/${value}`} target="_blank" rel="noopener noreferrer"
        aria-label={`${label} on Solana Explorer`} className="text-brand underline underline-offset-4">{value}</a>
    ) : "Invalid address"}
  </Fact>;
}

export const dynamic = "force-dynamic";

export default async function StoreImportsPage({ searchParams }: Props) {
  if (!isStoreImportEnabled()) notFound();
  const admin = await requireAdminSession();
  const { page: rawPage } = await searchParams;
  const page = typeof rawPage === "string" && /^[1-9]\d{0,5}$/.test(rawPage) ? Number(rawPage) : 1;
  const { items, hasNext } = await pendingStoreImports(admin.session.id, page);

  return <main className="page-shell max-w-4xl [overflow-wrap:anywhere]">
    <header className="flex items-center justify-between gap-3">
      <Link href="/admin" prefetch={false} className="text-sm font-bold text-brand underline underline-offset-4">Back to admin</Link>
      <ThemeToggle />
    </header>
    <div>
      <h1 className="text-3xl font-extrabold tracking-tight sm:text-5xl">Store imports</h1>
      <p className="mt-3 font-semibold">Approval enables private feedback only. It does not publish a public beta or grant APK access.</p>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        The publisher signed and we matched the live Store version. Check only the missing link:
        does the published Android package belong to this App Collection? Use an independent source such as the
        Publisher Portal. If uncertain, leave it pending.
      </p>
    </div>
    <ReviewQueue>
      {!items.length && <p className="py-8 text-center text-muted-foreground">No pending imports on this page.</p>}
      {items.map(item => {
        const { version, project } = item;
        const canApprove = !!version && isAddress(item.appMint) && isAddress(item.wallet) && isAddress(version.listingMint);
        return <article key={item.revision} aria-label={item.packageName} className="rounded-2xl border border-border bg-card p-4 sm:p-6">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-bold">{item.listingName ?? item.packageName}</h2>
            <span className="rounded-lg bg-brand-soft px-2 py-1 text-sm font-bold text-brand">Pending</span>
          </header>
          <p className="mt-1 text-sm">Store version <bdi>{version?.versionName ?? "unknown"}</bdi> (code {item.versionCode})</p>
          <dl className="mt-5 grid gap-4 sm:grid-cols-2">
            <Fact label="Android package">{item.packageName}</Fact>
            <Address label="App Collection (App NFT)" value={item.appMint} />
          </dl>
          <details className="mt-5 text-sm">
            <summary className="cursor-pointer font-semibold">Wallet and verification details</summary>
            <dl className="mt-4 grid gap-4 sm:grid-cols-2">
            {version && <Address label="Release NFT" value={version.listingMint} />}
            <Address label="Publisher wallet" value={item.wallet} />
            <Fact label="Reported authority">{item.authority}</Fact>
            <Fact label="Project ID">{item.projectId}</Fact>
            <Fact label="Publisher account ID">{item.ownerId}</Fact>
            <Fact label="Request revision">{item.revision}</Fact>
            <Fact label="Catalog checked (UTC)">{item.checkedAt.toISOString()}</Fact>
            <Fact label="Project package">{project.androidPackageName ?? "Not set"}</Fact>
            <Fact label="Project signer SHA-256">{project.approvedSignerSha256 ?? "Not set"}</Fact>
            {version && <>
              <Fact label="Store certificate SHA-256">{version.certificateSha256}</Fact>
              <Fact label="Reported APK SHA-256">{version.apkSha256}</Fact>
            </>}
            </dl>
          </details>
          <ReviewActions projectId={item.projectId} revision={item.revision} canApprove={canApprove} />
        </article>;
      })}
    </ReviewQueue>
    {(page > 1 || hasNext) && <nav aria-label="Pagination" className="flex items-center justify-center gap-3 text-sm">
      {page > 1 && <Link prefetch={false} href={`/admin/store-imports?page=${page - 1}`} className={buttonVariants({ variant: "outline" })}>Previous</Link>}
      <span aria-current="page">Page {page}</span>
      {hasNext && page < 999999 && <Link prefetch={false} href={`/admin/store-imports?page=${page + 1}`} className={buttonVariants({ variant: "outline" })}>Next</Link>}
    </nav>}
  </main>;
}
