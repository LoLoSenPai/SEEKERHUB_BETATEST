import { ArrowUpRight } from "lucide-react";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { PendingSubmitButton } from "@/src/components/ui/pending-submit-button";
import { ProjectForm } from "@/src/features/projects/project-form";
import { deleteProjectAction } from "@/src/features/projects/actions";
import { ProjectMediaManager } from "@/src/features/project-media/project-media-manager";
import { getProjectWorkspace } from "@/src/features/projects/workspace";

export default async function ProjectProfilePage({ params, searchParams }: {
  params: Promise<{ slug: string }>; searchParams: Promise<{ deleteError?: string }>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const { project, media, latest } = await getProjectWorkspace(slug);
  return (
    <>
      <section id="settings" className="scroll-mt-5">
        <h2 className="text-2xl font-bold">App profile</h2><p className="mb-5 mt-1 text-sm text-muted-foreground">Help testers recognize what they are downloading.</p>
        <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <div className="rounded-2xl border border-border bg-card p-5"><ProjectForm project={{ id: project.id, name: project.name, description: project.description, publisherName: project.publisherName }} />{project.androidPackageName ? <p className="mt-4 break-all text-xs text-muted-foreground">Android package: {project.androidPackageName}</p> : null}</div>
          <div id="images" className="min-w-0 scroll-mt-5 rounded-2xl border border-border bg-card p-5"><ProjectMediaManager projectId={project.id} initialMedia={media} /></div>
        </div>
        <details className="mt-6 rounded-2xl border border-danger/20 bg-card p-5" open={query.deleteError === "confirmation" || undefined}>
          <summary className="cursor-pointer text-sm font-semibold text-danger">Move this app to trash</summary>
          <p className="my-4 text-sm text-muted-foreground">Tester access stops immediately. Files stay in trash for seven days and still count against storage until purged.</p>
          <form action={deleteProjectAction} className="grid max-w-md gap-4">
            <input type="hidden" name="projectId" value={project.id} />
            {query.deleteError === "confirmation" ? <p role="alert" className="text-sm text-danger">The confirmation did not match the project name.</p> : null}
            <div className="grid gap-2"><Label htmlFor="confirmation">Type {project.name} to confirm</Label><Input id="confirmation" name="confirmation" placeholder={project.name} required /></div>
            <PendingSubmitButton variant="danger" idleLabel="Move project to trash" pendingLabel="Moving to trash..." />
          </form>
        </details>
      </section>
      {latest && <details className="mt-6 border-t border-border pt-4 text-sm">
        <summary className="cursor-pointer font-bold">Already on the Solana dApp Store?</summary>
        <p className="my-3 leading-6 text-muted-foreground">After publication, you can separately opt in to distribution to other Android users. SeekerHub does not send your private builds or tester feedback.</p>
        <a href="https://dapport.app/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-brand underline">Explore Dapport <ArrowUpRight size={16} aria-hidden="true" /></a>
      </details>}
    </>
  );
}
