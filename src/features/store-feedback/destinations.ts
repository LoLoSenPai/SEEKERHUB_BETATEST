export type TargetProject = {
  id: string; slug: string; name: string; androidPackageName: string | null;
  trashed: boolean; suspended: boolean;
  storeLink: { appMint: string; packageName: string; status: string } | null;
};

export type Candidate = { name: string; packageName: string; appMint: string; description: string | null };

// Only an absent parameter allows an untargeted import.
export function requestedProject(query: Record<string, unknown>, owned: TargetProject[]) {
  if (!("project" in query)) return undefined;
  if (typeof query.project !== "string" || !query.project || "appMint" in query || "packageName" in query) return null;
  return owned.find(project => project.slug === query.project) ?? null;
}

export function projectImportIssue(project: TargetProject): string | undefined {
  if (project.trashed) return "Restore this project from trash before importing.";
  if (project.suspended) return "This project is suspended.";
  if (project.storeLink) return "This project already has a Store connection. Check its status in the project.";
}

export function destinations(projects: TargetProject[], app: Candidate, full: boolean, fixedProjectId?: string) {
  const matchesLink = (project: TargetProject) => project.storeLink?.appMint === app.appMint ||
    project.storeLink?.packageName === app.packageName;
  const matching = projects.filter(project => matchesLink(project) || project.androidPackageName === app.packageName);
  if (fixedProjectId !== undefined) {
    const project = projects.find(item => item.id === fixedProjectId);
    let issue = project ? projectImportIssue(project) : "This project is unavailable.";
    if (!issue && project?.androidPackageName && project.androidPackageName !== app.packageName) {
      issue = "This app does not match the project's Android package.";
    }
    // A blank project must not bypass an existing package match. A known beta may share
    // its package with another beta, but not take over a Store connection.
    if (!issue && (project?.androidPackageName ? matching.some(matchesLink) : matching.length > 0)) {
      issue = "This app matches another project and cannot be linked here.";
    }
    return {
      choices: project && !issue ? [project] : [], linked: undefined, canCreate: false, issue,
      inTrash: !!project?.trashed, hasMatch: !!matching.length,
    };
  }
  const existing = matching.filter(project => project.storeLink?.appMint === app.appMint);
  const choices = (existing.length ? existing : matching.length ? matching : projects.filter(
    project => !project.androidPackageName && !project.storeLink,
  )).filter(project => !project.trashed && !project.suspended &&
    (!project.androidPackageName || project.androidPackageName === app.packageName) &&
    (!project.storeLink || (project.storeLink.appMint === app.appMint && project.storeLink.packageName === app.packageName)));
  const linked = choices.find(project => project.storeLink && ["ACTIVE", "PENDING"].includes(project.storeLink.status));
  return {
    choices, linked, canCreate: !full && !matching.length, issue: undefined,
    inTrash: matching.some(project => project.trashed), hasMatch: !!matching.length,
  };
}
