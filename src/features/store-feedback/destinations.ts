export type TargetProject = {
  id: string; slug: string; name: string; androidPackageName: string | null;
  trashed: boolean; suspended: boolean;
  storeLink: { appMint: string; packageName: string; status: string } | null;
};

export type Candidate = { name: string; packageName: string; appMint: string; description: string | null };

export function destinations(projects: TargetProject[], app: Candidate, full: boolean) {
  const matching = projects.filter(project => project.storeLink?.appMint === app.appMint ||
    project.storeLink?.packageName === app.packageName || project.androidPackageName === app.packageName);
  const existing = matching.filter(project => project.storeLink?.appMint === app.appMint);
  const choices = (existing.length ? existing : matching.length ? matching : projects.filter(
    project => !project.androidPackageName && !project.storeLink,
  )).filter(project => !project.trashed && !project.suspended &&
    (!project.androidPackageName || project.androidPackageName === app.packageName) &&
    (!project.storeLink || (project.storeLink.appMint === app.appMint && project.storeLink.packageName === app.packageName)));
  const linked = choices.find(project => project.storeLink && ["ACTIVE", "PENDING"].includes(project.storeLink.status));
  return {
    choices, linked, canCreate: !full && !matching.length,
    inTrash: matching.some(project => project.trashed), hasMatch: !!matching.length,
  };
}
