import { cn } from "@/src/lib/utils";

function Placeholder({ className }: { className: string }) {
  return <div className={cn("rounded-lg bg-muted", className)} />;
}

function Rows() {
  return <div className="divide-y divide-border">
    {[0, 1, 2].map(index => <div key={index} className="flex items-center gap-4 py-5">
      <Placeholder className="size-14 shrink-0 rounded-2xl" />
      <div className="flex-1 space-y-3">
        <Placeholder className="h-4 w-2/5 max-w-64" />
        <Placeholder className="h-3 w-2/3 max-w-96" />
      </div>
    </div>)}
  </div>;
}

export function WorkspaceLoading() {
  return <main className="flex min-h-screen">
    <span role="status" className="sr-only">Opening your workspace</span>
    <div aria-hidden="true" className="hidden w-[clamp(15rem,17vw,20rem)] shrink-0 space-y-6 border-r border-border bg-panel p-6 lg:block">
      <Placeholder className="mb-10 h-9 w-3/4" />
      <Placeholder className="h-11 w-full rounded-full" />
      <Placeholder className="h-6 w-1/2" />
      <Placeholder className="h-6 w-2/3" />
    </div>
    <div aria-hidden="true" className="mx-auto w-full max-w-[1500px] px-5 pt-9 motion-safe:animate-pulse sm:px-10">
      <Placeholder className="mb-6 h-9 w-56" />
      <Placeholder className="mb-4 h-28 w-full bg-brand-soft/60" />
      <Rows />
    </div>
  </main>;
}

export function BetaLoading({ catalog = false }: { catalog?: boolean }) {
  return <main className="mx-auto w-full max-w-[1330px] px-[clamp(1rem,4vw,3.25rem)]">
    <span role="status" className="sr-only">{catalog ? "Loading available betas" : "Loading beta details"}</span>
    <div aria-hidden="true" className="motion-safe:animate-pulse">
      <div className="mb-8 flex justify-between border-b border-border py-5">
        <Placeholder className="h-10 w-40" /><Placeholder className="h-10 w-24" />
      </div>
      {catalog ? <>
        <Placeholder className="h-36 bg-brand-soft/60 sm:h-52" />
        <Placeholder className="my-7 h-11 w-full max-w-xl" />
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map(i => <div key={i} className="space-y-5">
            <Placeholder className="aspect-[2/1]" /><Placeholder className="h-6 w-2/3" />
          </div>)}
        </div>
      </> : <div className="mt-14 grid gap-8 md:grid-cols-[1.3fr_1fr]">
        <div>
          <div className="mb-5 flex items-center gap-4">
            <Placeholder className="size-20 rounded-2xl" /><Placeholder className="h-9 w-1/2" />
          </div>
          <Placeholder className="aspect-[2/1] bg-brand-soft/60" />
        </div>
        <div className="space-y-5">
          <Placeholder className="h-7 w-1/2" /><Placeholder className="h-4 w-3/4" />
          <Placeholder className="h-4 w-2/3" /><Placeholder className="h-12 w-full" />
        </div>
      </div>}
    </div>
  </main>;
}
