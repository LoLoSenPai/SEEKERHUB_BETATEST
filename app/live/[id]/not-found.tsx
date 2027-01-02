import Link from "next/link";
import { WorkspaceArt } from "@/src/components/brand/workspace-art";

// Do not distinguish a reserved address from a private, closed or unknown page.
export default function UnavailableFeedback() {
  return <main className="grid min-h-svh place-items-center px-6 py-10 text-center">
    <div className="max-w-sm">
      <WorkspaceArt scene="mail" />
      <h1 className="mt-6 text-3xl font-bold tracking-tight text-balance">Feedback is not open</h1>
      <p className="mt-3 leading-6 text-muted-foreground">
        The developer may not have opened feedback yet, or you may need an invitation.
        Try this link again later.
      </p>
      <Link href="/" className="mt-6 inline-flex min-h-11 items-center font-semibold text-brand hover:underline">
        Visit SeekerHub
      </Link>
    </div>
  </main>;
}
