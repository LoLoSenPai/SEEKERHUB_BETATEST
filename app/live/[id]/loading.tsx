import { Loader2 } from "lucide-react";

export default function Loading() {
  return <p role="status" className="flex min-h-[50dvh] items-center justify-center gap-3 p-6 text-sm">
    <Loader2 className="size-5 animate-spin text-brand" />Checking the Store listing…
  </p>;
}
