import { sources, surfaces, views, type Surface } from "./dimensions";

export const periods = [7, 30, 90] as const;

export function impactPeriod(input: unknown, now = new Date()) {
  const days = periods.find(value => String(value) === input) ?? 30;
  const today = now.toISOString().slice(0, 10);
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - days + 1);
  return { days, start, today, now };
}

export const impactMetrics = {
  apps: ["Apps in testing", "Distinct projects with a tester action, across all builds."],
  publications: ["Builds published", "By publication date, including archived builds. Drafts excluded."],
  testers: ["Active testers", "Distinct tester accounts and guest IDs with an action. Not unique people."],
  requests: ["APK requests", "Download links requested by testers, including repeats. Not installs."],
  reports: ["Feedback reports", "Reports submitted by testers, regardless of current status."],
  retests: ["Retest results", "Results submitted by testers, including issues still present."],
  fixed: ["Fixes confirmed", "Retest results marked fixed by testers, not distinct issues."],
  sgt: ["SGT accounts", "Accounts with a latest recorded Seeker Genesis Token check that succeeded in this period. Not devices."],
} as const;

export const communityMetrics = {
  communityTesters: ["Tester accounts", "Distinct accounts that tested someone else's app."],
  communityPublishers: ["Publishers reached", "Distinct app owners with a tester action from another account."],
  communityApps: ["Apps with feedback", "Distinct apps with at least one report from another account."],
  communityFixes: ["Fixes confirmed", "Retests marked fixed by another account. Not distinct issues."],
} as const;

export const communityNote = "Excludes guests, unknown accounts and each app's own publisher. Counts accounts, not unique people.";

export const cohortMetrics = {
  accounts: ["New accounts", "Created in this period and currently non-guest."],
  builders: ["Became builders", "New accounts with a builder profile created since signup."],
  firstTests: ["Started testing", "New accounts with a first recorded tester action since signup."],
  both: ["Both roles", "New accounts that reached both milestones."],
  activated: ["Activated accounts", "Reached either milestone by the report cutoff, counted once."],
} as const;

export const surfaceLabels: Record<Surface, string> = {
  home: "Home", explore: "Explore", "sign-in": "Sign in", "sign-up": "Sign up",
  "click-publish": "Publish", "click-explore": "Open Explore", "click-listing": "View a beta", "click-demo": "Demo",
};

export type Totals = Record<keyof typeof impactMetrics | keyof typeof communityMetrics | keyof typeof cohortMetrics, bigint>;
export type TrafficRow = { surface: string; source: string; total: bigint };

function sum(rows: TrafficRow[]) {
  return rows.reduce((total, row) => total + row.total, 0n);
}

export function summarizeTraffic(data: TrafficRow[]) {
  const rows = data.filter(row => sources.some(s => s === row.source) && surfaces.some(s => s === row.surface));
  const pages = rows.filter(row => views.some(s => s === row.surface));
  const clicks = rows.filter(row => row.surface.startsWith("click-"));
  const bySource = sources.map(source => ({
    source,
    views: sum(pages.filter(row => row.source === source)),
    clicks: sum(clicks.filter(row => row.source === source)),
  })).filter(item => item.views || item.clicks);
  return {
    rows, bySource, views: sum(pages), clicks: sum(clicks),
    bySurface: surfaces.map(surface => ({
      surface, label: surfaceLabels[surface], total: sum(rows.filter(row => row.surface === surface)),
    })),
  };
}

export type ImpactReport = {
  period: ReturnType<typeof impactPeriod>;
  totals: Totals;
  traffic: ReturnType<typeof summarizeTraffic>;
};

export const actionNote = "A tester action is an APK request, feedback report or retest result.";
export const trafficNote = "Anonymous events, not unique visitors. No account or conversion attribution. Direct means no utm_source; other means unrecognized or ambiguous.";

export function impactCsv({ period, totals, traffic }: ImpactReport) {
  const rows = [["from_utc", "as_of_utc", "section", "metric", "source", "count", "definition"]];
  function add(section: string, metric: string, count: bigint, note: string, source = "") {
    rows.push([period.start.toISOString(), period.now.toISOString(), section, metric, source, String(count), note]);
  }
  for (const [section, metrics] of [["community", communityMetrics], ["impact", impactMetrics], ["new_account_cohort", cohortMetrics]] as const) {
    for (const [key, [label, note]] of Object.entries(metrics)) {
      const needsAction = ["apps", "testers", "firstTests", "activated"].includes(key);
      const definition = section === "community" ? `${note} ${communityNote} ${actionNote}` : needsAction ? `${note} ${actionNote}` : note;
      add(section, label, totals[key as keyof Totals], definition);
    }
  }
  add("traffic", "Page views", traffic.views, trafficNote);
  add("traffic", "Intent clicks", traffic.clicks, trafficNote);
  for (const row of traffic.rows) {
    add(row.surface.startsWith("click-") ? "clicks_by_source" : "views_by_source",
      surfaceLabels[row.surface as Surface], row.total, "utm_source on the current page.", row.source);
  }
  return rows.map(row => row.map(field => `"${field.replaceAll('"', '""')}"`).join(",")).join("\r\n") + "\r\n";
}
