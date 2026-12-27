import { Builds } from "@/src/features/projects/builds";

export default async function BuilderReleaseDetailPage({ params, searchParams }: {
  params: Promise<{ slug: string; releaseId: string }>;
  searchParams: Promise<{ published?: string; invite?: string }>;
}) {
  const { slug, releaseId } = await params;
  const { published, invite } = await searchParams;
  return <Builds slug={slug} releaseId={releaseId} published={Boolean(published)} invite={invite} />;
}
