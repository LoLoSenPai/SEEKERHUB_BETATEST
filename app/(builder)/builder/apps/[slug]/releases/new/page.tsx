import { notFound } from "next/navigation";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { BuilderJourney } from "@/src/components/layout/builder-journey";
import { ReleaseUploadForm } from "@/src/features/releases/release-upload-form";
import { copyPolicy } from "@/src/features/releases/release-wizard";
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
        id: true, slug: true, name: true, androidPackageName: true,
        inviteLinks: {
          where: { releaseId: null, inviteClaims: { some: { grantedAt: { not: null }, revokedAt: null } } },
          select: { id: true }, take: 1,
        },
        testerGroups: { select: { id: true, name: true }, orderBy: { name: "asc" } },
        _count: { select: { releases: { where: { deletedAt: null } }, inviteLinks: true } },
        releases: {
          where: { deletedAt: null, status: "PUBLISHED" },
          orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
          take: 1,
          select: {
            versionName: true,
            accessPolicy: {
              select: {
                requireInviteAcceptance: true, testerGroupId: true, requireLinkedWallet: true,
                requireVerifiedSeeker: true, requireSolanaMobile: true, allowPreviousReleases: true,
                walletEntries: { select: { address: true } },
              },
            },
          },
        },
      },
    }),
    prisma.release.count({ where: { project: { ownerId: userId } } }),
    prisma.releaseUploadSession.count({ where: activeUploadFilter(userId) }),
  ]);

  if (!project) {
    notFound();
  }

  const [last] = project.releases;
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
        packageName={project.androidPackageName}
        groups={project.testerGroups}
        previous={last ? {
          version: last.versionName,
          hasProjectPlaces: Boolean(project.inviteLinks.length),
          policy: last.accessPolicy ? copyPolicy(last.accessPolicy) : null,
        } : null}
        limits={{
          maxApkBytes: Number(profile.maxApkBytes), freeBytes: Number(freeBytes), effectiveBytes: Number(effectiveBytes),
          retained, active, maxStoredReleases: profile.maxStoredReleases,
        }}
      />
    </DashboardFrame>
  );
}
