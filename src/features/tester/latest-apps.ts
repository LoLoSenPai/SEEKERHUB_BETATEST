type LibraryRelease = {
  projectId: string;
  decision: { canViewMetadata: boolean; canDownload: boolean };
};

// Newest first. Replacing a locked build keeps the project's original position.
export function latestApps<T extends LibraryRelease>(releases: T[]): T[] {
  const selected = new Map<string, T>();
  for (const release of releases) {
    if (!release.decision.canViewMetadata) continue;
    const current = selected.get(release.projectId);
    if (!current || (!current.decision.canDownload && release.decision.canDownload)) {
      selected.set(release.projectId, release);
    }
  }
  return [...selected.values()];
}

// A signed link request is not evidence that the APK was installed.
export function lastRequested<T extends { downloadEvents: { createdAt: Date }[] }>(releases: T[]) {
  let latest: T | undefined;
  for (const release of releases) {
    const request = release.downloadEvents?.[0];
    if (request && (!latest || request.createdAt > latest.downloadEvents[0].createdAt)) latest = release;
  }
  return latest;
}
