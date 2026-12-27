"use client";

import dynamic from "next/dynamic";

const WalletSection = dynamic(() => import("./sign-in-wallet-section"), {
  ssr: false,
  loading: () => <p role="status" className="flex h-11 items-center justify-center rounded-xl bg-muted text-sm text-muted-foreground">Loading wallet sign in...</p>,
});

export function SignInWallet({ returnTo }: { returnTo: string }) {
  return <div className="min-h-[7.25rem] border-t border-border pt-4">
    <WalletSection returnTo={returnTo} />
  </div>;
}
