type TesterIdentity = {
  isAnonymous?: boolean | null;
  email: string;
  wallets?: { address: string; isPrimary?: boolean }[];
};

// Never use the signed-in account label (which may contain an email) for another user.
export const testerDisplaySelect = { id: true, name: true, isAnonymous: true } as const;
export type TesterDisplay = { id: string; name: string; isAnonymous: boolean };

export function publicTesterName(user: TesterDisplay) {
  if (user.isAnonymous) return null;
  const name = user.name.normalize("NFKC").trim().replace(/\s+/gu, " ");
  if (!name || name === user.id || /@|seekerhub\.local|\p{C}/iu.test(name)) return null;
  if (/^(?:temp|wallet|anonymous|guest|tester)(?:[-_:· ]+[a-z0-9-]+)?$/i.test(name)) return null;

  // Only abbreviate an address already used as a display name. Linked wallets are private.
  return name.replace(/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g, address =>
    `${address === name ? "Wallet " : ""}${address.slice(0, 4)}...${address.slice(-4)}`);
}

export function getTesterIdentityLabel(user: TesterIdentity) {
  if (user.isAnonymous) return "Guest tester";
  if (!user.email.trim().toLowerCase().endsWith("@seekerhub.local")) return user.email;
  const wallet = user.wallets?.find((entry) => entry.isPrimary) ?? user.wallets?.[0];
  return wallet ? `Wallet ${wallet.address.slice(0, 4)}...${wallet.address.slice(-4)}` : "Tester account";
}
