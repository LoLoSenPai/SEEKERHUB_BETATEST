export function latestApps<T extends { projectId: string }>(releases: T[]): T[] {
  const seen = new Set<string>();
  return releases.filter((release) => {
    if (seen.has(release.projectId)) return false;
    seen.add(release.projectId);
    return true;
  });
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
