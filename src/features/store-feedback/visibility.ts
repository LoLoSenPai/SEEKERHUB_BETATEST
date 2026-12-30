export const storeVisibilities = ["PRIVATE", "UNLISTED", "PUBLIC"] as const;
export type StoreVisibility = typeof storeVisibilities[number];

export function storeVisibility(link: { isPublic: boolean; unlistedId?: string | null }): StoreVisibility {
  if (link.isPublic) return "PUBLIC";
  return link.unlistedId ? "UNLISTED" : "PRIVATE";
}
