import { notFound, redirect } from "next/navigation";
import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { openBetasEnabled } from "@/src/features/betas/policy";
import { dapportBridgeEnabled, isStoreImportEnabled } from "@/src/features/store-feedback/enabled";
import { dapportTarget } from "@/src/features/store-feedback/dapport";
import { ImportWizard } from "@/src/features/store-feedback/import-wizard";
import { WalletProviders } from "@/src/features/wallet/wallet-providers";
import { prisma } from "@/src/lib/db";
import { requireBuilderSession } from "@/src/lib/session";

export const dynamic = "force-dynamic";

export default async function ImportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!isStoreImportEnabled()) notFound();
  const { user, builderProfile } = await requireBuilderSession();
  const query = await searchParams;
  const handoff = dapportBridgeEnabled() ? dapportTarget(query) : null;
  if (!handoff && ("appMint" in query || "packageName" in query)) notFound();
  const projects = await prisma.appProject.findMany({
    where: { ownerId: user.id },
    orderBy: { name: "asc" },
    select: {
      id: true, slug: true, name: true, androidPackageName: true, deletedAt: true, betaSuspendedAt: true,
      storeLink: { select: { packageName: true, appMint: true, status: true, liveId: true, isPublic: true } },
    },
  });
  if (handoff) {
    const existing = projects.find(p => !p.deletedAt && !p.betaSuspendedAt && p.storeLink?.appMint === handoff.appMint &&
      p.storeLink.packageName === handoff.packageName && (p.storeLink.status === "ACTIVE" || p.storeLink.status === "PENDING"));
    if (existing?.storeLink) {
      const link = existing.storeLink;
      redirect(link.status === "ACTIVE" && link.isPublic ? "/live/" + link.liveId : "/builder/apps/" + encodeURIComponent(existing.slug));
    }
  }
  return <DashboardFrame kind="builder" currentPath="/builder/import" title="Import from the dApp Store"
    subtitle="Bring a published Solana Mobile app into your workspace. No APK upload needed."
    identityLabel={user.email} identityName={user.name}>
    <WalletProviders>
      <ImportWizard key={handoff?.appMint + ":" + handoff?.packageName} handoff={handoff} allowPublic={openBetasEnabled()}
        full={projects.length >= builderProfile.maxProjects}
        projects={projects.map(({ deletedAt, betaSuspendedAt, ...project }) => ({
          ...project, trashed: !!deletedAt, suspended: !!betaSuspendedAt,
        }))} />
    </WalletProviders>
  </DashboardFrame>;
}
