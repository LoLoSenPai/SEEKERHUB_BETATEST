import { LoaderCircle } from "lucide-react";

export default function Loading() {
  return <main className="grid min-h-[65svh] place-items-center">
    <div role="status" className="flex items-center gap-3 text-sm font-semibold text-muted-foreground">
      <LoaderCircle aria-hidden="true" className="size-5 text-brand motion-safe:animate-spin" />
      Loading SeekerHub
    </div>
  </main>;
}
