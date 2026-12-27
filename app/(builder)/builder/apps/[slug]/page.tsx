import { redirect } from "next/navigation";
import { Builds } from "@/src/features/projects/builds";

export default async function BuilderProjectPage({ params, searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ deleteError?: string }>;
}) {
  const { slug } = await params;
  if ((await searchParams).deleteError === "confirmation") {
    redirect(`/builder/apps/${slug}/profile?deleteError=confirmation`);
  }
  return <Builds slug={slug} />;
}
