import Link from "next/link";
import { getProjectWorkspace } from "@/src/features/projects/workspace";
import { AppIcon } from "@/src/features/project-media/app-media";
import { ListingIcon } from "@/src/features/store-feedback/listing-media";
import { BuilderJourney } from "./builder-journey";
import { DashboardFrame } from "./dashboard-frame";
import { LinkProgress } from "./link-progress";
import styles from "./project-header.module.css";

export async function ProjectFrame({ slug, children }: { slug: string; children: React.ReactNode }) {
  const { project, session, latest, releases, media, useStoreIcon } = await getProjectWorkspace(slug);
  return <DashboardFrame kind="builder" currentPath={`/builder/apps/${project.slug}`}
    title={project.name} subtitle="" projectHeader compactHeader identityLabel={session.user.email} identityName={session.user.name}>
    <BuilderJourney projectSlug={project.slug} latestId={latest?.id}
      storeOnly={!releases.length && project.storeLink?.ownerId === session.user.id}>
      <div className={styles.breadcrumb}>
        <Link href="/builder">My apps<LinkProgress label="My apps" /></Link>
        <span aria-hidden="true">/</span><span>{project.name}</span>
      </div>
      <div className={styles.identity}>
        {useStoreIcon
          ? <ListingIcon src={project.storeLink?.listingIcon} name={project.name} className={styles.icon} />
          : <AppIcon media={media} name={project.name} className={styles.icon} />}
        <div className="min-w-0">
          <h1>{project.name}</h1>
          {project.description && <p>{project.description}</p>}
        </div>
      </div>
    </BuilderJourney>
    {children}
  </DashboardFrame>;
}
