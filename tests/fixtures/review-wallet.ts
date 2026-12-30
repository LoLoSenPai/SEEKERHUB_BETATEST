import type { BrowserContext } from "@playwright/test";
import nacl from "tweetnacl";
import bs58 from "bs58";

export const walletName = "Review Journey Wallet";

export async function installWallet(context: BrowserContext, keypair: nacl.SignKeyPair, name = walletName) {
  const signedMessages: Uint8Array[] = [];
  const address = bs58.encode(keypair.publicKey);
  const bridgeName = `__reviewSignWalletMessage_${address}`;
  const requests: Array<{ path: string; body: unknown }> = [];
  context.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && (path.startsWith("/api/wallet/") || path.startsWith("/api/auth/"))) {
      requests.push({ path, body: request.postDataJSON() });
    }
  });
  // Only message bytes cross the bridge. The ephemeral secret key stays in Node.
  await context.exposeFunction(bridgeName, (bytes: number[]) => {
    const message = Uint8Array.from(bytes);
    signedMessages.push(message);
    return Array.from(nacl.sign.detached(message, keypair.secretKey));
  });
  await context.addInitScript(({ address, publicKey, name, bridgeName }) => {
    // Context init scripts also run in opaque about:blank documents.
    if (!["http:", "https:"].includes(window.location.protocol)) return;
    const listeners = new Set<(properties: { accounts: typeof account[] }) => void>();
    const account = Object.freeze({
      address, publicKey: Uint8Array.from(publicKey),
      chains: ["solana:mainnet"], features: ["solana:signMessage", "solana:signTransaction"],
    });
    const connectionKey = `__reviewWalletConnected:${address}`;
    let connected = sessionStorage.getItem(connectionKey) === address;
    const accounts = () => connected ? [account] : [];
    const notify = () => listeners.forEach((listener) => listener({ accounts: accounts() }));
    // Ordinary Wallet Standard only: no Seeker Connect feature or SGT attestation.
    const wallet = {
      version: "1.0.0", name,
      icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMiIgaGVpZ2h0PSIzMiI+PHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiBmaWxsPSIjMDA4ODg4Ii8+PC9zdmc+",
      chains: ["solana:mainnet"],
      get accounts() { return accounts(); },
      features: {
        "standard:connect": { version: "1.0.0", connect: async (options?: { silent?: boolean }) => {
          if (!options?.silent) {
            connected = true;
            sessionStorage.setItem(connectionKey, address);
            notify();
          }
          return { accounts: accounts() };
        } },
        "standard:disconnect": { version: "1.0.0", disconnect: async () => {
          connected = false;
          sessionStorage.removeItem(connectionKey);
          notify();
        } },
        "standard:events": { version: "1.0.0", on: (event: string, listener: (properties: { accounts: typeof account[] }) => void) => {
          if (event !== "change") throw new Error(`Unexpected wallet event: ${event}`);
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        } },
        // Required for adapter compatibility, but transactions are forbidden here.
        "solana:signTransaction": { version: "1.0.0", supportedTransactionVersions: ["legacy", 0],
          signTransaction: async () => { throw new Error("Wallet journey must never sign transactions."); } },
        "solana:signMessage": { version: "1.0.0", signMessage: async (...inputs: Array<{ message: Uint8Array; account: { address: string } }>) => {
          if (!connected) throw new Error("Wallet not connected.");
          const bridge = window as unknown as Record<string, (bytes: number[]) => Promise<number[]>>;
          return Promise.all(inputs.map(async (input) => {
            if (input.account.address !== address) throw new Error("Unexpected signing account.");
            const signature = await bridge[bridgeName](Array.from(input.message));
            return { signedMessage: input.message, signature: Uint8Array.from(signature), signatureType: "ed25519" };
          }));
        } },
      },
    };
    type Registry = { register: (candidate: typeof wallet) => unknown };
    const register = (registry: Registry) => { registry.register(wallet); };
    window.addEventListener("wallet-standard:app-ready", (event) => register((event as CustomEvent<Registry>).detail));
    window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
  }, { address, publicKey: Array.from(keypair.publicKey), name, bridgeName });
  return { signedMessages, requests };
}
