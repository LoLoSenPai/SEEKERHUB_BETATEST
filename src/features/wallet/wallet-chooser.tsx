"use client";

import { useState, type ReactNode } from "react";
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { useWallet, type Wallet } from "@solana/wallet-adapter-react";
import { WalletIcon, WalletModalContext } from "@solana/wallet-adapter-react-ui";
import { DialogPanel } from "@/src/components/ui/dialog-panel";

// Keep the adapter's selection API, but use our accessible dialog and locally hosted fonts.
export function WalletChooserProvider({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  return (
    <WalletModalContext.Provider value={{ visible, setVisible }}>
      {children}
      {visible && <WalletChooser dismiss={() => setVisible(false)} />}
    </WalletModalContext.Provider>
  );
}

function WalletChooser({ dismiss }: { dismiss: () => void }) {
  const { wallets, select } = useWallet();
  const installed = wallets.filter(wallet => wallet.readyState === WalletReadyState.Installed);
  const others = wallets.filter(wallet => wallet.readyState !== WalletReadyState.Installed);

  function option(wallet: Wallet) {
    const { name } = wallet.adapter;
    return (
      <li key={name}>
        <button type="button" className="flex w-full items-center gap-3 rounded-xl bg-surface p-3 text-left font-semibold hover:bg-brand-soft"
          onClick={() => { select(name); dismiss(); }}>
          <WalletIcon wallet={wallet} alt="" className="size-7 shrink-0 object-contain" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
          {wallet.readyState === WalletReadyState.Installed &&
            <span className="ml-auto shrink-0 text-xs text-brand">Detected</span>}
        </button>
      </li>
    );
  }

  return (
    <DialogPanel title="Choose a Solana wallet" closeLabel="Close wallet chooser" onDismiss={dismiss} className="w-[min(25rem,94vw)]">
      <div className="space-y-3 p-4">
        {!wallets.length ? (
          <p className="text-sm leading-6 text-muted-foreground">
            No wallet detected. Open this page in a Solana wallet browser, or enable a Solana wallet extension and reload.
          </p>
        ) : (
          <ul className="space-y-2">{(installed.length ? installed : others).map(option)}</ul>
        )}
        {installed.length > 0 && others.length > 0 && (
          <details>
            <summary className="py-2 text-sm font-semibold text-brand">Other wallets</summary>
            <ul className="mt-1 space-y-2">{others.map(option)}</ul>
          </details>
        )}
      </div>
    </DialogPanel>
  );
}
