import type { LiveLink } from "@/src/features/store-feedback/catalog";

type Beta = { release: { projectId: string }; priority: number };
type Entry<T> = { beta: T; store?: LiveLink } | { beta?: undefined; store: LiveLink };

// Keep the dashboard's existing order on ties, including apps with no Store activity.
export function compareStoreActivity(a?: LiveLink, b?: LiveLink) {
  return (b?.unread ?? 0) - (a?.unread ?? 0) || (b?.needsReply ?? 0) - (a?.needsReply ?? 0);
}

// Project ID, never display name or version, ties the two independently authorized channels together.
export function libraryByProject<T extends Beta>(betas: T[], links: LiveLink[]) {
  const remaining = new Map(links.map(link => [link.projectId, link]));
  const entries: Entry<T>[] = betas.map(beta => {
    const store = remaining.get(beta.release.projectId);
    remaining.delete(beta.release.projectId);
    return { beta, store };
  });
  for (const store of remaining.values()) entries.push({ store });
  return entries.sort((a, b) => compareStoreActivity(a.store, b.store)
    || (b.beta?.priority ?? 0) - (a.beta?.priority ?? 0));
}
