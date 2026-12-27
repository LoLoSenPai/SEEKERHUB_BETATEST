import { afterEach, describe, expect, it, vi } from "vitest";
import ImpactPage from "@/app/admin/impact/page";
import { GET } from "@/app/admin/impact/export/route";
import { impactPeriod, summarizeTraffic, type Totals } from "./report";

const mocks = vi.hoisted(() => ({ admin: vi.fn(), query: vi.fn() }));
vi.mock("@/src/lib/session", () => ({ requireAdminSession: mocks.admin }));
vi.mock("@/src/lib/db", () => ({ prisma: { $queryRaw: mocks.query } }));

afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

describe("community report", () => {
  it("counts today as a UTC day across leap days, with closed window options", () => {
    const now = new Date("2024-03-01T22:45:00-03:00");
    expect(impactPeriod("7", now).start.toISOString()).toBe("2024-02-25T00:00:00.000Z");
    expect(impactPeriod("90", now).start.toISOString()).toBe("2023-12-04T00:00:00.000Z");
    for (const days of [undefined, ["7"], "9000", "7d", "-1"]) {
      expect(impactPeriod(days, now).days).toBe(30);
    }
  });

  it("keeps clicks out of view counts and rejects unexpected stored dimensions", () => {
    const result = summarizeTraffic([
      { source: "x", surface: "home", total: 4n },
      { source: "direct", surface: "explore", total: 2n },
      { source: "x", surface: "click-publish", total: 1n },
      { source: "direct", surface: "invite", total: 1n },
      { source: "=BAD()", surface: "home", total: 99n },
    ]);
    expect(result.views).toBe(6n);
    expect(result.clicks).toBe(1n);
    expect(result.rows).toHaveLength(3);
    expect(result.bySource).toEqual([{ source: "x", views: 4n, clicks: 1n }, { source: "direct", views: 2n, clicks: 0n }]);
  });

  it("checks admin access before either route can query anything", async () => {
    mocks.admin.mockRejectedValue(new Error("redirect"));
    await expect(ImpactPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("redirect");
    await expect(GET(new Request("https://hub.test/admin/impact/export"))).rejects.toThrow("redirect");
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("exports a private CSV with aggregate definitions and no source-level conversions", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-03T10:00:00Z"));
    const totals: Totals = {
      accounts: 4n, firstTests: 2n, builders: 2n, both: 1n, activated: 3n, apps: 1n, publications: 2n,
      testers: 2n, reports: 1n, requests: 9n, retests: 2n, fixed: 1n, sgt: 1n,
      communityTesters: 1n, communityPublishers: 1n, communityApps: 1n, communityFixes: 0n,
    };
    mocks.query.mockResolvedValueOnce([totals]).mockResolvedValueOnce([
      { source: "discord", surface: "home", total: 5n },
      { source: "private@example.test", surface: "home", total: 3n },
    ]);
    const response = await GET(new Request("https://hub.test/admin/impact/export?days=7"));
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toContain("seekerhub-impact-2026-01-03-7d.csv");
    const body = await response.text();
    expect(body).toContain('"2025-12-28T00:00:00.000Z","2026-01-03T10:00:00.000Z"');
    expect(body).toContain('"new_account_cohort","Activated accounts","","3"');
    expect(body).toContain('"community","Tester accounts","","1"');
    expect(body).toContain("Excludes guests");
    expect(body).toContain('"views_by_source","Home","discord","5"');
    expect(body).toContain("Not installs");
    expect(body).not.toContain("private@example.test");
    expect(body.split("\r\n").filter(line => line.includes("discord"))).toHaveLength(1);
  });
});
