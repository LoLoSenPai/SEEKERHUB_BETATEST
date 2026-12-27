import { notFound } from "next/navigation";
import { ReleaseUploadForm } from "@/src/features/releases/release-upload-form";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { appWideCounts, previousRelease } from "@/src/features/releases/publication-context";
import { prisma } from "@/src/lib/db";
import { activeUploadFilter, uploadCapacity } from "@/src/lib/upload-capacity";
import { getWorkspaceSession } from "@/src/features/projects/workspace";

export default async function NewReleasePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const session = await getWorkspaceSession();
  const { builderProfile: profile, user: { id: userId } } = session;
  const [project, retained, active] = await Promise.all([
    prisma.appProject.findFirst({
      where: { slug, ownerId: userId, deletedAt: null },
      select: {
        id: true, slug: true, name: true, androidPackageName: true, publisherName: true, betaSuspendedAt: true,
        testerGroups: { select: { id: true, name: true }, orderBy: { name: "asc" } },
      },
    }),
    prisma.release.count({ where: { project: { ownerId: userId } } }),
    prisma.releaseUploadSession.count({ where: activeUploadFilter(userId) }),
  ]);

  if (!project) {
    notFound();
  }

  const [last, counts] = await Promise.all([previousRelease(prisma, project.id), appWideCounts(prisma, project.id)]);
  const { freeBytes, effectiveBytes } = uploadCapacity(profile);

  return (
    <>
      <h2 className="text-2xl font-bold">{last ? "Upload a new build" : "Upload your first build"}</h2>
      <p className="mt-1 mb-6 text-sm text-muted-foreground">Choose who can test. Nothing uploads until you confirm.</p>
      <ReleaseUploadForm
        projectId={project.id}
        projectSlug={project.slug}
        projectName={project.name}
        openBetasEnabled={openBetasEnabled() && !project.betaSuspendedAt}
        publisherName={project.publisherName}
        packageName={project.androidPackageName}
        groups={project.testerGroups}
        previous={last}
        counts={counts}
        limits={{
          maxApkBytes: Number(profile.maxApkBytes), freeBytes: Number(freeBytes), effectiveBytes: Number(effectiveBytes),
          retained, active, maxStoredReleases: profile.maxStoredReleases,
        }}
      />
    </>
  );
}
