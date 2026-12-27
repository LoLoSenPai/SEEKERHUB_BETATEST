import { beforeEach, describe, expect, it, vi } from "vitest";
import { getReleaseTesterCount } from "@/src/features/projects/builder-stats";
import { releaseAnalyticsClaimScope } from "@/src/lib/analytics";

const count = vi.hoisted(() => vi.fn());
vi.mock("@/src/lib/db", () => ({ prisma: { user: { count } } }));

const release = {
  id: "version", projectId: "app", publishedAt: new Date("2026-01-01T00:00:00Z"),
  betaListing: null, analytics: { uniqueTesters: 3 }, _count: { enrollments: 2 },
};

describe("publisher tester identities", () => {
  beforeEach(() => { count.mockReset(); });

  it("uses only enrollments for an open listing, regardless of app-wide grants", async () => {
    const open = { ...release, betaListing: { id: "listing" } };
    expect(releaseAnalyticsClaimScope(open)).toEqual({ id: { in: [] } });
    expect(await getReleaseTesterCount(open)).toBe(2);
    expect(await getReleaseTesterCount({ ...open, _count: { enrollments: 0 } })).toBe(0);
    expect(count).not.toHaveBeenCalled();
  });

  it("uses the existing counts for a private release with a single source", async () => {
    expect(await getReleaseTesterCount({ ...release, _count: { enrollments: 0 } })).toBe(3);
    expect(await getReleaseTesterCount({ ...release, analytics: { uniqueTesters: 0 } })).toBe(2);
    expect(count).not.toHaveBeenCalled();
  });

  it("counts users once across retests and scoped grants, not the sum of both sources", async () => {
    count.mockResolvedValue(4);
    expect(await getReleaseTesterCount(release)).toBe(4);
    expect(count).toHaveBeenCalledExactlyOnceWith({ where: { OR: [
      { betaEnrollments: { some: { releaseId: release.id } } },
      { inviteClaims: { some: {
        ...releaseAnalyticsClaimScope(release), grantedAt: { not: null }, revokedAt: null,
      } } },
    ] } });
  });
});
