import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { WorkspaceArt } from "@/src/components/brand/workspace-art";
import { TrashList, type TrashItem } from "@/src/features/projects/trash-list";
import { prisma } from "@/src/lib/db";
import { requireBuilderSession } from "@/src/lib/session";

export default async function BuilderTrashPage() {
  const { user } = await requireBuilderSession();
  const base = { id: true, deletedAt: true, purgeAfter: true } as const;
  const buildAsset = { select: { fileSizeBytes: true } } as const;
  const [projects, releases] = await Promise.all([
    prisma.appProject.findMany({
      where: { ownerId: user.id, deletedAt: { not: null } },
      select: {
        ...base, name: true, androidPackageName: true, storeLink: { select: { projectId: true } },
        releases: { select: { buildAsset, deletedAt: true } },
        media: { select: { fileSizeBytes: true } },
      },
    }),
    prisma.release.findMany({
      where: { deletedAt: { not: null }, project: { ownerId: user.id, deletedAt: null } },
      select: { ...base, versionName: true, versionCode: true, project: { select: { name: true } }, buildAsset },
    }),
  ]);

  const items: TrashItem[] = [
    ...projects.map(p => ({
      ref: { kind: "project" as const, id: p.id, deletedAt: p.deletedAt!.toISOString() },
      name: p.name, detail: p.androidPackageName ?? "App draft", until: p.purgeAfter?.getTime() ?? 0,
      bytes: p.releases.reduce((n, r) => n + Number(r.buildAsset?.fileSizeBytes ?? 0), 0)
        + p.media.reduce((n, m) => n + Number(m.fileSizeBytes), 0),
      builds: p.releases.length, store: !!p.storeLink,
      excluded: p.releases.filter(r => r.deletedAt?.getTime() !== p.deletedAt?.getTime()).length,
    })),
    ...releases.map(r => ({
      ref: { kind: "release" as const, id: r.id, deletedAt: r.deletedAt!.toISOString() },
      name: r.project.name, detail: `v${r.versionName} (#${r.versionCode})`, until: r.purgeAfter?.getTime() ?? 0,
      bytes: Number(r.buildAsset?.fileSizeBytes ?? 0), builds: 1, store: false, excluded: 0,
    })),
  ];
  items.sort((a, b) => a.until - b.until);
  const subtitle = "Restore apps and builds for 7 days. Space is freed once deletion finishes.";
  return <DashboardFrame kind="builder" currentPath="/builder/trash" title="Trash" subtitle={subtitle}
    customHeader={items.length ? <div className="mb-6 flex items-center justify-between gap-4">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Trash</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">{subtitle}</p>
      </div>
      <div className="hidden sm:block"><WorkspaceArt scene="trash" /></div>
    </div> : undefined}>
    <TrashList items={items} initialTime={new Date().getTime()} />
  </DashboardFrame>;
}
