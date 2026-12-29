import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { getProjectMedia } from "@/src/features/project-media/queries";
import { currentListing } from "@/src/features/betas/policy";
import { prisma } from "@/src/lib/db";
import { requireBuilderSession } from "@/src/lib/session";

// Deduplicate only within this server render. Private media links must not enter a shared cache.
export const getWorkspaceSession = cache(() => requireBuilderSession());

export const getProjectOverview = cache(async (slug: string) => {
  const session = await getWorkspaceSession();
  const project = await prisma.appProject.findFirst({
    where: { ownerId: session.user.id, slug, deletedAt: null },
    select: {
      id: true, slug: true, name: true, description: true, publisherName: true, androidPackageName: true,
      releases: {
        where: { deletedAt: null },
        orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
        select: {
          id: true, versionName: true, versionCode: true, status: true,
          buildAsset: { select: { fileSizeBytes: true } },
          betaListing: { select: { mode: true, review: true, changesRequested: true, withdrawnAt: true } },
        },
      },
    },
  });
  if (!project) notFound();
  const releases = project.releases.map(currentListing);
  const latest = releases.find(build => build.status === "PUBLISHED");
  return { session, project, releases, latest };
});

export const getProjectWorkspace = cache(async (slug: string) => {
  const overview = await getProjectOverview(slug);
  return { ...overview, media: await getProjectMedia(overview.project.id) };
});

export type ProjectWorkspace = Awaited<ReturnType<typeof getProjectWorkspace>>;
