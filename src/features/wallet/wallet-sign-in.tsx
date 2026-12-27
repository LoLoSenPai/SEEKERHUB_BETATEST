"use client";

import { ContinueWithWallet } from "./continue-with-wallet";
import { useWalletAction } from "./use-wallet-action";
import type { WalletSgtContext } from "./wallet-request";

export function WalletSignIn({ returnTo = "/tester", sgtContext, compact }: { returnTo?: string; sgtContext?: WalletSgtContext; compact?: boolean }) {
  const action = useWalletAction();
  const connect = <ContinueWithWallet action={action} sgtContext={sgtContext} compact={compact} onAuthenticated={() => returnTo} />;
  if (compact) return connect;
  return (
    <div className="mt-4 grid gap-3 rounded-[1.5rem] border border-border bg-muted/50 p-4">
      <div>
        <div className="text-sm font-semibold">Continue with wallet</div>
        <div className="mt-1 text-xs leading-5 text-muted-foreground">Recover your apps and feedback with the same wallet. New wallet? Create an account with it.</div>
      </div>
      {connect}
    </div>
  );
}
