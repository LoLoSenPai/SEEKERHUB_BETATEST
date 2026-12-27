import { ProjectFrame } from "@/src/components/layout/project-frame";

export default async function ProjectLayout({ params, children }: {
  params: Promise<{ slug: string }>; children: React.ReactNode;
}) {
  const { slug } = await params;
  return <ProjectFrame slug={slug}>{children}</ProjectFrame>;
}
