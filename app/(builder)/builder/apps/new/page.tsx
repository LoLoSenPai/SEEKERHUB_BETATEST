import { DashboardFrame } from "@/src/components/layout/dashboard-frame";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/src/components/ui/card";
import { ProjectForm } from "@/src/features/projects/project-form";
import { requireBuilderSession } from "@/src/lib/session";

export default async function NewAppProjectPage() {
  const session = await requireBuilderSession();

  return (
    <DashboardFrame
      kind="builder"
      currentPath="/builder/apps/new"
      title="Create app project"
      subtitle="Tell testers what they’ll be installing. You can add images and upload your first APK next."
      identityLabel={session.user.email} identityName={session.user.name}
    >
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>App details</CardTitle>
          <CardDescription className="mb-5">Use one project per app. Publish future updates here too.</CardDescription>
        </CardHeader>
        <CardContent>
          <ProjectForm />
        </CardContent>
      </Card>
    </DashboardFrame>
  );
}
