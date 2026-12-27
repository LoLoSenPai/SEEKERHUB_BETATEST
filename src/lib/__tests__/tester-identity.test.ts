import { describe, expect, it } from "vitest";
import { getTesterIdentityLabel } from "@/src/lib/tester-identity";
import { getProjectTesterLabel } from "@/src/lib/tester-identity.server";

describe("builder-facing tester labels", () => {
  const user = { id: "private-id", name: "Anonymous", isAnonymous: false,
    email: "private@example.test", wallets: [{ address: "private-wallet", isPrimary: true }] };
  const guest = getProjectTesterLabel("notes", user);

  it("uses only the app and tester for the guest code", () => {
    expect(guest).toMatch(/^Guest · [0-9A-Z]{6}$/);
    expect(getProjectTesterLabel("notes", { ...user, isAnonymous: true, name: "Hidden name" })).toBe(guest);
    expect(getProjectTesterLabel("another", user)).not.toBe(guest);
    expect(getProjectTesterLabel("notes", { ...user, id: "another" })).not.toBe(guest);
  });

  it.each(["", "  ", "Guest tester", "WALLET tester", "Tester account", "temp-abc", "Wallet-a123",
    "temp-a@SeekerHub.local", "Private <private@example.test>", "Guest · ABC123", "private-id"])(
    "does not use a generated or identifying name: %s", name => {
      expect(getProjectTesterLabel("notes", { ...user, name })).toBe(guest);
    });

  it("uses an existing display name, never a private linked wallet", () => {
    expect(getProjectTesterLabel("notes", { ...user, name: "  Ana   Li " })).toBe("Ana Li");
    expect(getProjectTesterLabel("notes", { ...user, name: "ana.skr" })).toBe("ana.skr");
    expect(getProjectTesterLabel("notes", { ...user, name: "123456789ABCDEFGHJKLMNPQRSTUVWXYZ" })).toBe("Wallet 1234...WXYZ");
  });
});

describe("tester identity labels", () => {
  const secondary = { address: "1111222233334444", isPrimary: false };
  const primary = { address: "5555666677778888", isPrimary: true };

  it("keeps an anonymous tester labeled as guest even with a wallet", () => {
    expect(getTesterIdentityLabel({ isAnonymous: true, email: "temp@seekerhub.local", wallets: [primary] })).toBe("Guest tester");
  });

  it("displays a real email instead of substituting a linked wallet", () => {
    expect(getTesterIdentityLabel({ isAnonymous: false, email: "tester@example.test", wallets: [primary] })).toBe("tester@example.test");
  });

  it("hides a synthetic wallet-account email and prefers the primary wallet", () => {
    expect(getTesterIdentityLabel({ isAnonymous: false, email: "wallet-random@seekerhub.local", wallets: [secondary, primary] })).toBe("Wallet 5555...8888");
  });

  it("falls back to the first wallet when no primary is marked", () => {
    expect(getTesterIdentityLabel({ email: "wallet-random@seekerhub.local", wallets: [secondary] })).toBe("Wallet 1111...4444");
  });

  it.each([undefined, []])("does not expose an internal email when wallets are absent (%j)", (wallets) => {
    expect(getTesterIdentityLabel({ email: "wallet-random@seekerhub.local", wallets })).toBe("Tester account");
  });
});
