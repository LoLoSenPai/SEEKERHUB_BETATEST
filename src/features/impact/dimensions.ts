export const views = ["home", "explore", "sign-in", "sign-up"] as const;
export const intents = ["publish", "explore", "listing", "demo"] as const;
export const surfaces = [...views, "click-publish", "click-explore", "click-listing", "click-demo"] as const;
export const campaigns = ["x", "discord", "telegram", "solana-mobile", "dapport"] as const;
export const sources = [...campaigns, "direct", "other"] as const;
export const batchLimit = 8;

export type Surface = typeof surfaces[number];
export type Source = typeof sources[number];
export type TrafficEvent = [Surface, Source];

export function publicView(path: string) {
  // Beta URLs alone cannot distinguish public listings from unlisted builds.
  switch (path) {
    case "/": return "home";
    case "/explore": return "explore";
    case "/sign-in": return "sign-in";
    case "/sign-up": return "sign-up";
    default: return null;
  }
}

export function trafficSource(search: string): Source {
  const values = new URLSearchParams(search).getAll("utm_source");
  if (!values.length) return "direct";
  if (values.length !== 1) return "other";
  return campaigns.find(source => source === values[0].toLowerCase()) ?? "other";
}
