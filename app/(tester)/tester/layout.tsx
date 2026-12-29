import { WalletProviders } from "@/src/features/wallet/wallet-providers";

// Keep wallet initialization inside the parent loading boundary so it cannot
// update a still-streaming tester form before hydration.
export default function TesterLayout({ children }: { children: React.ReactNode }) {
  return <WalletProviders>{children}</WalletProviders>;
}
