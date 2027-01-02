import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, Globe, Link2, LockKeyhole, PackageOpen } from "lucide-react";
import { LinkProgress } from "@/src/components/layout/link-progress";
import { Badge } from "@/src/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/src/components/ui/card";
import { buttonVariants } from "@/src/components/ui/button";
import { PendingSubmitButton } from "@/src/components/ui/pending-submit-button";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { AppBanner, AppIcon, AppScreenshots } from "@/src/features/project-media/app-media";
import { getProjectMedia } from "@/src/features/project-media/queries";
import { trashReleaseAction } from "@/src/features/releases/actions";
import { ReleaseUploadForm } from "@/src/features/releases/release-upload-form";
import { appWideCounts, previousRelease, readInvitationDraft } from "@/src/features/releases/publication-context";
import { copyPolicy } from "@/src/features/releases/release-wizard";
import { prisma } from "@/src/lib/db";
import { formatBytes } from "@/src/lib/utils";
import { getProjectOverview, getProjectWorkspace, type ProjectWorkspace } from "./workspace";
import { getReleaseForOwner } from "./queries";
import { BuildPicker } from "./build-picker";
import { BuildDetail, type OwnerBuild, TestNotes, AudienceDescription } from "./build-detail";
import { TesterPreview } from "./tester-preview";
import styles from "./builds.module.css";
import { StorePanel } from "@/src/features/store-feedback/store-panel";
import { isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { ReservedGameLink } from "@/src/features/store-feedback/game-links-panel";
import { reservedLiveId } from "@/src/features/store-feedback/reserved-link";
import { storeSummaries } from "@/src/features/store-feedback/summaries";

function versionInfo(build: ProjectWorkspace["releases"][number]) {
  if (build.status === "DRAFT") return { label: "Draft", icon: null };
  if (build.status === "ARCHIVED") return { label: "Archived", icon: null };
  if (!build.betaListing) return { label: "Private", icon: LockKeyhole };
  if (build.betaListing.mode === "UNLISTED") return { label: "Unlisted", icon: Link2 };
  if (build.betaListing.changesRequested) return { label: "Changes requested", icon: Globe };
  const labels = { PENDING: "In review", APPROVED: "Public", REJECTED: "Rejected", SUSPENDED: "Suspended" };
  return { label: labels[build.betaListing.review], icon: Globe };
}

async function Draft({ release }: { release: OwnerBuild }) {
  const { project } = release;
  const { slug } = project;
  const [previous, counts] = await Promise.all([
    previousRelease(prisma, release.projectId), appWideCounts(prisma, release.projectId),
  ]);
  const saved = readInvitationDraft(release.invitationDraft);
  const policy = release.accessPolicy ? copyPolicy(release.accessPolicy) : undefined;
  // A group deleted after validation must not silently turn into unrestricted access.
  if (policy && saved?.testerGroupId && !policy.testerGroupId) policy.testerGroupId = saved.testerGroupId;
  return <>
    <Card id="draft" className="rounded-2xl">
        <CardHeader><div className="flex flex-wrap items-center gap-3"><CardTitle>Prepare your release</CardTitle><Badge>Draft</Badge></div><CardDescription>v{release.versionName} ({release.versionCode}) · {release.buildAsset ? formatBytes(release.buildAsset.fileSizeBytes) : "No APK"}</CardDescription></CardHeader>
        <CardContent>
          {release.invitationDraft != null && !saved ? <p role="alert" className="mb-4 text-danger">Saved link settings could not be read. Review the scope, places and expiration before publishing.</p> : null}
          <ReleaseUploadForm key={release.id} projectId={release.projectId} projectSlug={slug} projectName={release.project.name}
            openBetasEnabled={openBetasEnabled() && !project.betaSuspendedAt} publisherName={project.publisherName}
            packageName={release.project.androidPackageName} previous={previous} counts={counts}
            groups={release.project.testerGroups.map(({ id, name }) => ({ id, name }))}
            draft={{ id: release.id, version: release.versionName, policy, invitation: saved?.invitation,
              certificate: release.buildAsset?.androidDebugCertificate ? "debug"
                : release.buildAsset?.signerSha256 && release.buildAsset.androidDebugCertificate === false ? "verified" : "unknown",
              notes: !saved && release.changelog === "Draft release" ? "" : release.changelog }} />
        </CardContent>
      </Card>
      <form action={trashReleaseAction} className="mt-5"><input type="hidden" name="releaseId" value={release.id} /><input type="hidden" name="projectSlug" value={slug} /><PendingSubmitButton variant="ghost" idleLabel="Move draft to trash" pendingLabel="Moving draft..." /></form>
  </>;
}

async function Preview({ release, workspace }: { release: OwnerBuild; workspace: ProjectWorkspace }) {
  const listing = release.betaListing;
  const profile = listing ?? workspace.project;
  // A published listing can have a different name, banner and screenshots from the current app profile.
  const sameMedia = listing && listing.mediaIds.length === workspace.media.length &&
    listing.mediaIds.every((id, index) => id === workspace.media[index].id);
  const media = listing && !sameMedia ? await getProjectMedia(workspace.project.id, listing) : workspace.media;
  return <div className="min-w-0">
    {media.some(item => item.kind === "BANNER") && <div className="hidden min-[800px]:block"><AppBanner media={media} /></div>}
    <TesterPreview>
      {media.some(item => item.kind === "BANNER") && <AppBanner media={media} />}
      <div className="flex items-center gap-3">
        <AppIcon media={media} name={profile.name} />
        <div><h3 className="text-xl font-bold">{profile.name}</h3>
          <p className="text-sm text-muted-foreground">v{release.versionName}{release.buildAsset && ` · ${formatBytes(release.buildAsset.fileSizeBytes)}`}</p>
        </div>
      </div>
      {profile.description && <p className="text-sm leading-6">{profile.description}</p>}
      <div className="rounded-xl bg-muted p-4 text-sm"><AudienceDescription release={release} /></div>
      <AppScreenshots media={media} />
      <TestNotes notes={listing?.testingFocus || release.changelog} />
    </TesterPreview>
  </div>;
}

export async function Builds({ slug, releaseId, invite, published }: {
  slug: string; releaseId?: string; invite?: string; published?: boolean;
}) {
  const { project, releases, latest, session } = await getProjectOverview(slug);
  const base = `/builder/apps/${project.slug}`;
  const selected = releaseId ?? latest?.id;
  const [workspace, release, store] = await Promise.all([
    getProjectWorkspace(slug),
    selected ? getReleaseForOwner(slug, selected, session.user.id) : null,
    storeSummaries(session.user.id, project.id),
  ]);
  const link = store.get(project.id);
  const storePanel = link
    ? <StorePanel link={link} hideIdentity={workspace.useStoreIcon && link.listingName === project.name} />
    : isStoreImportEnabled() && openBetasEnabled() && !project.storeLink && !project.betaSuspendedAt &&
      <ReservedGameLink liveId={reservedLiveId(project.id)} slug={project.slug} />;
  if (selected && !release) notFound();
  if (!releases.length && link) return <>
    {storePanel}
    <section className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-4">
      <div className="min-w-0 flex-[1_1_18rem]">
        <h2 className="font-bold">Test a separate beta</h2>
        <p className="mt-1 text-sm text-muted-foreground">Upload a signed APK for testers without changing Store feedback.</p>
      </div>
      <Link href={base + "/releases/new"} className={buttonVariants({ variant: "outline", size: "sm" })}>
        <PackageOpen aria-hidden size={16} />Add beta APK<LinkProgress label="upload" />
      </Link>
    </section>
  </>;
  if (!releases.length) {
    return <>{storePanel}<section className="max-w-xl py-5">
      <PackageOpen aria-hidden="true" className="mb-4 size-8 text-brand" />
      <h2 className="text-2xl font-bold">No builds yet</h2>
      <p className="mt-2 mb-5 leading-6 text-muted-foreground">Start with a signed APK. You’ll choose who can join before you publish.</p>
      <Link className={buttonVariants()} href={`${base}/releases/new`}>Upload your first APK <LinkProgress label="upload" /></Link>
      <Link className="ml-4 inline-flex min-h-11 items-center gap-2 text-sm font-bold text-brand hover:underline" href={`${base}/profile`}>Edit app profile <LinkProgress label="profile" /></Link>
    </section></>;
  }
  const versions = releases.map(build => {
    const { label, icon } = versionInfo(build);
    const version = releases.some(other => other.id !== build.id && build.versionName === other.versionName)
      ? `${build.versionName} (#${build.versionCode})` : build.versionName;
    return { build, label, icon, version, href: `${base}/releases/${build.id}` };
  });
  const draft = releases.find(build => build.status === "DRAFT");
  const isDraft = release?.status === "DRAFT";
  return <>{storePanel}<div className={styles.workspace}>
    <div className={styles.mobile}>
      <BuildPicker selected={selected ? `${base}/releases/${selected}` : ""}
        options={versions.map(({ href, label, version }) => ({ href, version, label: `${version} · ${label}` }))} />
    </div>
    <div className={styles.versions}>
      <h2 className="mb-4 text-2xl font-extrabold xl:mb-5 xl:text-[1.8rem]">Versions</h2>
      <nav aria-label="Build versions" className="space-y-1">
        {versions.map(({ build, label, icon: Icon, version, href }) =>
          <Link key={build.id} href={href} className={styles.version} aria-current={build.id === selected ? "page" : undefined}>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-0 text-lg font-extrabold tracking-tight tabular-nums [overflow-wrap:anywhere] xl:text-[1.625rem]">{version}</span>
                {build.id === latest?.id && <span className="rounded-full bg-brand px-2.5 py-0.5 text-xs font-bold text-background xl:text-sm">Latest</span>}
              </div>
              <span className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground xl:text-[1.0625rem]">
                {Icon && <Icon aria-hidden="true" className="size-[1.125em]" />}{label}
                {build.buildAsset && <span>· {formatBytes(build.buildAsset.fileSizeBytes)}</span>}
              </span>
            </div>
            <ChevronRight className="size-5 shrink-0" aria-hidden="true" /><LinkProgress label={version} />
          </Link>)}
      </nav>
    </div>
    <div className={styles.detail} key={selected}>
      {release ? isDraft ? <Draft release={release} />
        : <BuildDetail release={release} published={published} invite={invite}
            profile={{ name: project.name, description: project.description, mediaIds: workspace.media.map(item => item.id) }} />
        : <section>
          <h2 className="text-2xl font-bold">{draft ? "Finish your draft" : "No active build"}</h2>
          <p className="my-4 text-muted-foreground">{draft ? "Choose who can test before sharing." : "Choose an archived build to manage it or upload a new one."}</p>
          {draft && <Link className={buttonVariants()} href={`${base}/releases/${draft.id}#draft`}>Continue draft<LinkProgress label="draft" /></Link>}
        </section>}
    </div>
    {release && !isDraft && <div className={styles.preview} key={`preview-${selected}`}><Preview release={release} workspace={workspace} /></div>}
  </div></>;
}
