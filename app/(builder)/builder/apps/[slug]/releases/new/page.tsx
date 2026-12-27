import { notFound } from "next/navigation";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { BuilderJourney } from "@/src/components/layout/builder-journey";
import { ReleaseUploadForm } from "@/src/features/releases/release-upload-form";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { appWideCounts, previousRelease } from "@/src/features/releases/publication-context";
import { prisma } from "@/src/lib/db";
import { activeUploadFilter, uploadCapacity } from "@/src/lib/upload-capacity";
import { requireBuilderSession } from "@/src/lib/session";

export default async function NewReleasePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const session = await requireBuilderSession();
  const { builderProfile: profile, user: { id: userId } } = session;
  const [project, retained, active] = await Promise.all([
    prisma.appProject.findFirst({
      where: { slug, ownerId: userId, deletedAt: null },
      select: {
        id: true, slug: true, name: true, androidPackageName: true, publisherName: true, betaSuspendedAt: true,
        testerGroups: { select: { id: true, name: true }, orderBy: { name: "asc" } },
        _count: { select: { releases: { where: { deletedAt: null } }, inviteLinks: true } },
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
    <DashboardFrame
      kind="builder"
      currentPath="/builder"
      title={`${last ? "Update" : "First release for"} ${project.name}`}
      subtitle="Prepare your build and review who can test it. Nothing uploads until you confirm."
      identityLabel={session.user.email}
    >
      <BuilderJourney
        projectSlug={project.slug}
        current="release"
        releaseCount={project._count.releases}
        inviteCount={project._count.inviteLinks}
      />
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
    </DashboardFrame>
  );
}
