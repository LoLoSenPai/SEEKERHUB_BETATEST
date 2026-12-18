import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import InvitePage, { generateMetadata } from "@/app/invite/[token]/page";
import { verifyInviteImageKey } from "@/src/features/invites/preview-image";
import { getInvitePreview } from "@/src/features/projects/queries";

const mocks = vi.hoisted(() => ({ find: vi.fn(), media: vi.fn(), session: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/src/lib/db", () => ({ prisma: { inviteLink: { findFirst: mocks.find } } }));
vi.mock("@/src/lib/session", () => ({ getSession: mocks.session }));
vi.mock("@/src/features/project-media/queries", () => ({ getProjectMedia: mocks.media }));
vi.mock("@/src/features/wallet/wallet-providers", () => ({
  WalletProviders: () => { throw new Error("Wallet must not mount"); },
}));
vi.mock("@/src/features/invites/invite-claim-card", () => ({
  InviteClaimCard: () => { throw new Error("No claim for a full invite"); },
}));

const full = {
  maxUses: 2, _count: { inviteClaims: 2 }, inviteClaims: [],
  project: { id: "p", name: "Private beta", releases: [] },
  release: { projectId: "p", id: "private-release", versionName: "secret-version" },
};

async function render() {
  const page = await InvitePage({ params: Promise.resolve({ token: "secret-token" }) });
  return renderToStaticMarkup(page);
}

describe("invite preview", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.find.mockResolvedValue(full);
    mocks.session.mockResolvedValue(null);
  });

  it("only exposes fullness and sign-in recovery to a visitor, before wallet or media", async () => {
    expect(await getInvitePreview("secret-token")).toEqual({ isFull: true, destination: null });
    const markup = await render();
    expect(markup).toContain("This invitation is full");
    expect(markup).toContain("/sign-in?intent=tester");
    expect(markup).not.toMatch(/Private beta|private-release|secret-|claim as guest|Continue with wallet/);
    expect(mocks.media).not.toHaveBeenCalled();
    const { select } = mocks.find.mock.calls[0][0];
    expect(select.inviteClaims).toBe(false);
    expect(select._count.select.inviteClaims.where).toEqual({ grantedAt: { not: null } });
    expect(select).not.toHaveProperty("tokenCiphertext");
  });

  it.each([null, full])("keeps unavailable and full invitations generic for link unfurling", async (row) => {
    mocks.find.mockResolvedValue(row);
    const meta = await generateMetadata({ params: Promise.resolve({ token: "secret-token" }) });
    expect(meta.robots).toEqual({ index: false, follow: false });
    expect(JSON.stringify(meta)).not.toMatch(/secret-|Private beta|private-release|invite-images/);
    expect(mocks.media).not.toHaveBeenCalled();
  });

  it("uses only the selected build and its icon, with no private URL or claim credentials", async () => {
    mocks.find.mockResolvedValue({
      ...full, id: "invite1", maxUses: null,
      release: { ...full.release, versionName: "v1.2", buildAsset: { fileSizeBytes: 10485760n },
        accessPolicy: { requireLinkedWallet: false, requireVerifiedSeeker: false, _count: { walletEntries: 1 } } },
    });
    mocks.media.mockResolvedValue([
      { kind: "SCREENSHOT", id: "private-screen", url: "signed-screen" },
      { kind: "ICON", id: "icon1", url: "signed-icon", width: 512, height: 512 },
    ]);
    const meta = await generateMetadata({ params: Promise.resolve({ token: "secret-token" }) });
    expect(meta.openGraph?.title).toBe("Private beta v1.2 | Android beta");
    expect(meta.description).toMatch(/APK.*10 MB.*Solana wallet required/);
    expect(JSON.stringify(meta)).not.toMatch(/secret-|signed-|private-screen/);
    const image = (meta.openGraph?.images as { url: string }[])[0];
    const key = new URL(image.url).pathname.split("/").pop()!;
    expect(verifyInviteImageKey(key)).toEqual({ inviteId: "invite1", mediaId: "icon1" });
    expect(verifyInviteImageKey(key.replace("icon1", "icon2"))).toBeNull();
    expect(verifyInviteImageKey(key.replace("invite1", "invite2"))).toBeNull();
  });

  it("does not imply a particular APK or leak a screenshot on a project invite", async () => {
    mocks.find.mockResolvedValue({ ...full, id: "projectInvite", maxUses: null, release: null });
    mocks.media.mockResolvedValue([{ kind: "SCREENSHOT", id: "private-screen", url: "signed-screen" }]);
    const meta = await generateMetadata({ params: Promise.resolve({ token: "secret-token" }) });
    expect(meta.openGraph?.title).toBe("Private beta | Android beta");
    expect(meta.description).toContain("Guest access available");
    expect(JSON.stringify(meta)).not.toMatch(/APK|private-screen|signed-screen|invite-images/);
  });

  it("only looks for the session's active grant and preserves guest recovery", async () => {
    mocks.session.mockResolvedValue({ user: { id: "me", isAnonymous: true } });
    mocks.find.mockResolvedValue({ ...full, inviteClaims: [{ grantedAt: new Date() }] });
    const markup = await render();
    expect(markup).toContain("/tester/releases/private-release");
    expect(markup).toContain("/sign-in?intent=tester");
    expect(mocks.media).not.toHaveBeenCalled();
    expect(mocks.find.mock.calls[0][0].select.inviteClaims.where).toEqual({
      userId: "me", revokedAt: null, grantedAt: { not: null },
    });
  });

  it("does not send an ungranted session to a private release", async () => {
    mocks.session.mockResolvedValue({ user: { id: "other", isAnonymous: false } });
    const markup = await render();
    expect(markup).toContain("Open tester library");
    expect(markup).not.toContain("private-release");
  });

  it.each([null, 3])("keeps an open link usable without exposing claims or limits (max %s)", async (maxUses) => {
    mocks.find.mockResolvedValue({ ...full, maxUses });
    const preview = await getInvitePreview("token");
    expect(preview?.isFull).toBe(false);
    expect(preview).not.toHaveProperty("_count");
    expect(preview).not.toHaveProperty("inviteClaims");
    expect(preview).not.toHaveProperty("maxUses");
  });
});
