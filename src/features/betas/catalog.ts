import type { BetaCategory, BetaMode } from "@prisma/client";
import type { ProjectMediaItem } from "@/src/features/project-media/types";

export const categories = { GAMES: "Games", DEFI: "DeFi", SOCIAL: "Social", TOOLS: "Tools", OTHER: "Other" } as const;
export const audiences = { ANDROID: "No wallet needed", WALLET: "Solana wallet", SGT: "SGT required" } as const;

export type BetaCard = {
  id: string;
  mode: BetaMode;
  category: BetaCategory;
  name: string;
  publisherName: string;
  description: string | null;
  testingFocus: string;
  featured: boolean;
  version: string;
  size: string;
  audience: keyof typeof audiences;
  remaining: number | null;
  closesAt: string | null;
  media: ProjectMediaItem[];
  joined: boolean;
};

export const pageSize = 12;

type Params = Record<string, string | string[] | undefined>;
export function exploreFilters(params: Params) {
  function choice<T extends object>(values: T, key: unknown) {
    return typeof key === "string" && Object.hasOwn(values, key) ? key as keyof T : null;
  }
  return {
    q: typeof params.q === "string" ? params.q.trim().slice(0, 100) : "",
    category: choice(categories, params.category),
    access: choice(audiences, params.access),
    page: typeof params.page === "string" && /^[1-9]\d{0,5}$/.test(params.page) ? Number(params.page) : 1,
  };
}
export type ExploreFilters = ReturnType<typeof exploreFilters>;

export function exploreUrl(filters: Partial<ExploreFilters> = {}) {
  const values = new URLSearchParams();
  if (filters.q) values.set("q", filters.q);
  if (filters.category) values.set("category", filters.category);
  if (filters.access) values.set("access", filters.access);
  if (filters.page && filters.page > 1) values.set("page", String(filters.page));
  return "/explore" + (values.size ? "?" + values.toString() : "");
}
