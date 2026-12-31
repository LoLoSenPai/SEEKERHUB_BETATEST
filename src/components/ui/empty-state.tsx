import { WorkspaceArt } from "@/src/components/brand/workspace-art";

export function EmptyState({
  title,
  description,
  action,
  scene,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  scene?: "mail" | "package";
}) {
  return (
    <div className="rounded-[1.75rem] border border-dashed border-border bg-card px-6 py-10 text-center shadow-sm">
      {scene && <div className="mb-4"><WorkspaceArt scene={scene} /></div>}
      <h3 className="text-xl font-semibold">{title}</h3>
      <p className="mx-auto mt-3 max-w-xl text-sm leading-7 text-muted-foreground">{description}</p>
      {action ? <div className="mt-6 flex justify-center">{action}</div> : null}
    </div>
  );
}
