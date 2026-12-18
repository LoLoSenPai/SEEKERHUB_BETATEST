"use client";

import { useRef, useState, useTransition } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import styles from "@/src/features/tester/beta.module.css";
import { authClient } from "@/src/lib/auth-client";
import { useDeviceContext } from "@/src/features/seeker/use-device-context";
import { ContinueWithWallet } from "@/src/features/wallet/continue-with-wallet";
import { useWalletAction } from "@/src/features/wallet/use-wallet-action";
import { safeReturnTo } from "@/src/lib/redirect";

class InviteSessionExpiredError extends Error {}
class InviteFullError extends Error {}

export function InviteClaimCard({
  token,
  projectName,
  walletRequired = false,
  walletRecommended = false,
  seekerRequired = false,
  seekerRecommended = false,
  combinedSeekerCheck = false,
  currentIdentity = null,
}: {
  token: string;
  projectName: string;
  walletRequired?: boolean;
  walletRecommended?: boolean;
  seekerRequired?: boolean;
  seekerRecommended?: boolean;
  combinedSeekerCheck?: boolean;
  currentIdentity?: string | null;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [navigating, startTransition] = useTransition();
  const [walletChosen, setWalletChosen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const guestLocked = useRef(false);
  const walletAction = useWalletAction();
  const { persistDeviceProfile } = useDeviceContext();

  async function claim() {
    await persistDeviceProfile();
    const response = await fetch(`/api/invites/${encodeURIComponent(token)}/claim`, {
      method: "POST",
      credentials: "same-origin",
    });
    if (response.status === 401) throw new InviteSessionExpiredError("Your session expired. Sign in again to open this beta.");
    const payload = await response.json();
    if (response.status === 409 && payload.code === "INVITE_FULL") {
      throw new InviteFullError("This invitation is full. Sign in with an existing tester account to recover access.");
    }
    if (!response.ok) throw new Error(payload.error ?? "Unable to claim invite.");
    return safeReturnTo(payload.redirectTo, "/tester");
  }

  return (
    <section aria-label={`${projectName} invitation access`}>
      {seekerRequired && (
        <Image src="/images/seeker-check.webp" width={840} height={240} alt=""
          className="mx-auto mb-4 aspect-[3.5/1] h-auto w-full max-w-md object-contain" />
      )}
      <div className={seekerRequired ? "px-1" : "border-t border-border px-1 pt-6 lg:border-0 lg:pt-0"}>
        <h2 className={`${styles.display} text-[clamp(1.625rem,7.2vw,2.25rem)]`}>
          {seekerRequired ? "Seeker Genesis Token required" : "Open this beta"}
        </h2>
        <p className="mt-3 text-base leading-snug text-pretty sm:text-lg">
          {currentIdentity ? "Open with your current tester account. Any wallet or SGT requirements are checked before download."
            : seekerRequired ? "Connect the wallet that holds your SGT and sign a message to join this beta."
            : walletRequired ? "Wallet access is required for this beta. Create or recover your tester access before opening it."
            : "Use a wallet to keep or recover your tester access, or start as a guest in this browser."}
        </p>
      </div>
      <div className="mt-5 space-y-4">
        {currentIdentity ? <p className="break-words text-sm text-muted-foreground">Signed in as <span className="font-semibold text-foreground">{currentIdentity}</span></p> : null}
        {currentIdentity || !walletRequired ? <Button
          size="lg"
          className="h-auto min-h-13 w-full rounded-2xl px-3 py-3 text-base font-bold"
          variant="primary"
          disabled={loading || navigating || walletAction.pending || (!currentIdentity && walletChosen)}
          onClick={async () => {
            if (guestLocked.current || walletAction.pending || (!currentIdentity && walletChosen)) return;
            guestLocked.current = true;
            setLoading(true);
            setError(null);
            try {
              // A previously durable session must never fall back to guest creation.
              if (!currentIdentity) {
                const session = await authClient.getSession();
                if (!session.data) {
                  const guestResult = await authClient.signIn.anonymous();
                  if (guestResult.error) throw new Error(guestResult.error.message);
                }
              }
              const destination = await claim();
              startTransition(() => {
                router.push(destination);
                router.refresh();
                setLoading(false);
              });
            } catch (error) {
              setError(error instanceof Error ? error.message : "Invite claim failed. Please try again.");
              guestLocked.current = false;
              if (error instanceof InviteSessionExpiredError || error instanceof InviteFullError) {
                startTransition(() => {
                  router.refresh();
                  setLoading(false);
                });
              } else {
                setLoading(false);
              }
            }
          }}
        >
          {loading || navigating ? "Opening beta access..." : currentIdentity ? "Open beta access" : "Open beta access as guest"}
        </Button> : null}
        {!currentIdentity || walletRequired || walletRecommended ? (
          <div className={styles.wallet}>
            <ContinueWithWallet action={walletAction} disabled={loading || navigating} sgtContext={combinedSeekerCheck ? { inviteToken: token } : undefined}
              onChoose={() => { setWalletChosen(true); setError(null); }} onAuthenticated={claim} />
          </div>
        ) : null}
        {!currentIdentity && !walletRequired && walletChosen ? <Button type="button" variant="ghost" disabled={walletAction.pending || loading || navigating}
          onClick={() => setWalletChosen(false)}>Choose guest access instead</Button> : null}
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
        {seekerRequired ? (
          <details className={styles.disclosure}>
            <summary>What is an SGT?<ChevronDown aria-hidden="true" /></summary>
            <p>A Seeker Genesis Token (SGT) is a token in your wallet linked to a Solana Seeker. This beta requires a check of your SGT ownership before download. Verification lasts 24 hours and does not prove you are using a Seeker.</p>
          </details>
        ) : walletRecommended || seekerRecommended ? (
          <details className={styles.disclosure}>
            <summary>Wallet and Seeker requirements<ChevronDown aria-hidden="true" /></summary>
            <p>
              {walletRequired ? "A wallet is required." : currentIdentity ? "Some builds require a wallet. Your current account requirements will be checked before download." : "Some builds require a wallet. Using one now is recommended; guest access remains available for standard builds."}
              {seekerRecommended ? " Some builds also require Seeker Genesis Token verification. SGT verification is valid for 24 hours and does not prove hardware trust." : ""}
            </p>
          </details>
        ) : null}
        <p className="text-sm leading-5 text-muted-foreground">
          Reopening this link with the same tester account does not use another tester place. {currentIdentity ? "Your current tester account will be used." : walletRequired ? "Use the same wallet to recover access on another browser." : "Guest access remains tied to this browser until you add a recovery email or wallet."}
        </p>
      </div>
    </section>
  );
}
