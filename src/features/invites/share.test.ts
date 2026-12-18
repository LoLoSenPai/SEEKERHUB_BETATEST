import { describe, expect, it, vi } from "vitest";
import { inviteStatus, releaseSharing } from "./share";

vi.mock("@/src/lib/env", () => ({ getClientEnv: () => ({ NEXT_PUBLIC_APP_URL: "https://example.test/" }) }));
vi.mock("@/src/lib/invite", () => ({
  decryptInviteToken: (cipher: string) => {
    if (cipher === "broken") throw new Error("Old key");
    return "token";
  },
  buildInviteShareUrl: (token: string, url: string) => url + "invite/" + token,
}));

const now = new Date("2026-01-03T00:00:00Z");
const release = { id: "latest", projectId: "app", status: "PUBLISHED", deletedAt: null,
  accessPolicy: { testerGroupId: "group", requireInviteAcceptance: true } } as const;
const link = { id: "single", label: "QA", projectId: "app", releaseId: "latest", testerGroupId: "group", tokenCiphertext: "valid",
  maxUses: 2, _count: { inviteClaims: 1 }, revokedAt: null, expiresAt: null };
const wide = { ...link, id: "wide", releaseId: null };

describe("shareable links", () => {
  it.each([
    { releaseId: "previous" }, { projectId: "other" }, { testerGroupId: null }, { testerGroupId: "other" },
    { revokedAt: now }, { expiresAt: now }, { tokenCiphertext: "broken" }, { tokenCiphertext: null }, { maxUses: 1 },
  ])("excludes unavailable links: %o", changes => {
    expect(releaseSharing(release, [{ ...link, ...changes }], undefined, now).kind).toBe("needs-link");
  });

  it("prefers version scope and never silently replaces a selected link", () => {
    expect(releaseSharing(release, [wide, link])).toMatchObject({ kind: "invite", appWide: false, remaining: 1 });
    expect(releaseSharing(release, [wide, link], "wide")).toMatchObject({ kind: "invite", appWide: true });
    expect(releaseSharing(release, [wide, { ...link, maxUses: 1 }], "single").kind).toBe("needs-link");
  });

  it("does not promote archived builds, or ask allowlisted testers to claim another link", () => {
    const archived = { ...release, status: "ARCHIVED" } as const;
    expect(inviteStatus(link, [archived], now)).toBe("no matching build");
    expect(releaseSharing(archived, [link]).kind).toBe("unavailable");
    expect(releaseSharing({ ...release, accessPolicy: { ...release.accessPolicy, requireInviteAcceptance: false } }, [link]))
      .toEqual({ kind: "direct", url: "https://example.test/tester/releases/latest" });
  });
});
