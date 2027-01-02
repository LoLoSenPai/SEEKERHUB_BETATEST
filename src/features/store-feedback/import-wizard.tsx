"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import bs58 from "bs58";
import { ArrowLeft, ArrowRight, Check, ChevronRight, Fingerprint, Loader2, Search, ShieldCheck, Wallet } from "lucide-react";
import { Button, buttonVariants } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { WalletConnectButton } from "@/src/features/wallet/wallet-connect-button";
import { storeRequest } from "./client";
import { destinations, type Candidate, type TargetProject } from "./destinations";
import type { StoreVisibility } from "./visibility";
import { VisibilityOptions, visibilityOptions } from "./visibility-options";

type Props = {
  projects: TargetProject[]; full: boolean; allowPublic: boolean;
  fixedProject?: TargetProject;
  handoff?: Pick<Candidate, "appMint" | "packageName"> | null;
};
type SearchResult = { apps: Candidate[]; partial: boolean };
type Review = { message: string; nonce: string; name?: string; description?: string | null };
type ImportResult = { slug: string; status: "ACTIVE" | "PENDING"; visibility: StoreVisibility; isPublic: boolean };
const short = (value: string) => value.slice(0, 6) + "..." + value.slice(-6);

export function ImportWizard(props: Props) {
  const { publicKey, connected, disconnecting, wallet: selected } = useWallet();
  const wallet = connected && !disconnecting ? publicKey?.toBase58() : undefined;
  // Changing accounts invalidates all results and the pending signature.
  return <Wizard key={wallet ? selected?.adapter.name + ":" + wallet : "offline"} {...props} wallet={wallet} />;
}

function Wizard({ projects, full, wallet, handoff, fixedProject, allowPublic }: Props & { wallet?: string }) {
  const { signMessage, wallet: selected } = useWallet();
  const [results, setResults] = useState<SearchResult>();
  const [app, setApp] = useState<Candidate>();
  const [target, setTarget] = useState("");
  const [selection, setSelection] = useState<StoreVisibility>("PRIVATE");
  const visibility = selection === "PUBLIC" && !allowPublic ? "PRIVATE" : selection;
  const [review, setReview] = useState<Review & { projectId: string | null; visibility: StoreVisibility }>();
  const [completed, setCompleted] = useState<ImportResult>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const mounted = useRef(false);
  const destination = app && destinations(projects, app, full, fixedProject?.id);
  const project = destination?.choices.find(p => p.id === (fixedProject?.id ?? target));
  // Only an explicit creation choice can send null to the import API.
  const projectId = project?.id ?? (target === "new" && destination?.canCreate ? null : undefined);
  const step = completed ? 3 : !results ? 0 : review ? 2 : 1;

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // The adapter can change accounts before React commits the new wallet.
  function currentWallet() {
    return mounted.current && !!wallet && selected?.adapter.connected && selected.adapter.publicKey?.toBase58() === wallet;
  }

  async function run(label: string, work: () => Promise<void>) {
    if (submitting.current || !currentWallet()) return;
    submitting.current = true;
    setError("");
    setBusy(label);
    try {
      await work();
    } catch (reason) {
      if (!currentWallet()) return;
      setError(reason instanceof Error && !(reason instanceof TypeError) ? reason.message :
        "Connection interrupted. Check My apps before trying again.");
    } finally {
      if (mounted.current) setBusy("");
      submitting.current = false;
    }
  }

  function choose(candidate: Candidate) {
    if (!fixedProject) {
      const { choices, canCreate, hasMatch } = destinations(projects, candidate, full);
      setTarget(hasMatch && choices.length === 1 ? choices[0].id : canCreate ? "new" : "");
    }
    setSelection("PRIVATE");
    setError("");
    setApp(candidate);
  }

  function search(appMint?: string) {
    return run("Finding apps...", async () => {
      const result = await storeRequest<SearchResult>({ action: "search", wallet, appMint: handoff?.appMint ?? appMint });
      if (!currentWallet()) return;
      if (handoff) {
        const match = result.apps.find(item => item.appMint === handoff.appMint && item.packageName === handoff.packageName);
        if (!match) throw new Error("We couldn't verify this app with this wallet. Check the publisher wallet and try again.");
        setResults({ ...result, apps: [match] });
        choose(match);
        return;
      }
      const pkg = fixedProject?.androidPackageName;
      setResults(pkg ? { ...result, apps: result.apps.filter(item => item.packageName === pkg) } : result);
    });
  }

  const discover = useEffectEvent(() => { void search(); });
  useEffect(() => {
    if (!wallet) return;
    // Cancel the first scheduled lookup during Strict Mode's effect replay.
    const timer = window.setTimeout(discover, 0);
    return () => window.clearTimeout(timer);
  }, [wallet]);

  function prepare() {
    if (!app || projectId === undefined) return;
    return run("Checking app details...", async () => {
      const choice = { projectId, visibility };
      const prepared = await storeRequest<Review>({
        action: "prepare", ...choice, wallet, appMint: app.appMint, packageName: app.packageName,
      });
      if (currentWallet()) setReview({ ...prepared, ...choice });
    });
  }

  function submit() {
    if (!review || !app || !signMessage || review.visibility !== visibility || review.projectId !== projectId) return;
    return run("Waiting for signature...", async () => {
      let signature: Uint8Array;
      try {
        signature = await signMessage(new TextEncoder().encode(review.message));
      } catch {
        throw new Error("Signature not completed. No changes were made.");
      }
      if (!currentWallet()) return;
      setBusy("Verifying Store version...");
      try {
        const result = await storeRequest<ImportResult>({
          action: "submit", nonce: review.nonce, signature: bs58.encode(signature),
          packageName: app.packageName, projectId: review.projectId, visibility: review.visibility,
        });
        if (currentWallet()) setCompleted(result);
      } catch (reason) {
        if (currentWallet()) setReview(undefined);
        throw reason;
      }
    });
  }

  const find = <Button type="button" disabled={!!busy} onClick={() => search()}><Search size={16} />
    {handoff ? "Find this app" : "Find my apps"}</Button>;
  return <div className="grid max-w-5xl items-start gap-6 lg:grid-cols-[minmax(0,1fr)_17rem]">
    <div aria-busy={!!busy} className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card">
      <ol className="grid grid-cols-3 gap-3 border-b border-border bg-muted/40 px-4 py-4 text-xs font-semibold sm:px-6 sm:text-sm">
        {["Wallet", "App", "Review"].map((item, index) =>
          <li key={item} aria-current={index === step ? "step" : undefined}
            className={"flex items-center gap-2 " + (index > step ? "text-muted-foreground" : "text-brand")}>
            <span className={"grid size-6 shrink-0 place-items-center rounded-full " +
              (index === step ? "bg-primary text-primary-foreground" : "border border-current/30")}>
              {index < step ? <Check size={14} /> : index + 1}
            </span>{item}
          </li>)}
      </ol>
      <div className="space-y-5 p-5 sm:p-7">
        {fixedProject && !completed && <div className="space-y-1 rounded-xl bg-brand-soft p-4 text-sm">
          <p className="break-words">Link to <strong>{fixedProject.name}</strong></p>
          {fixedProject.androidPackageName && <p className="break-all font-mono text-xs">{fixedProject.androidPackageName}</p>}
          <p>Public visibility activates your in-app feedback button.</p>
          <Link className="inline-block font-semibold text-brand hover:underline"
            href={"/builder/apps/" + encodeURIComponent(fixedProject.slug)}>Back to project</Link>
        </div>}
        {results && !completed && <button type="button" disabled={!!busy} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
          onClick={() => {
            setError("");
            if (review) setReview(undefined);
            else if (handoff) { setApp(undefined); setResults(undefined); }
            else if (app) setApp(undefined);
            else setResults(undefined);
          }}><ArrowLeft size={16} />{review ? "Destination" : app && !handoff ? "All results" : "Wallet"}</button>}
        {completed ? <>
          <div role="status" className="space-y-3">
            <p className="break-words text-sm font-semibold text-brand">{review?.name ?? app?.name}</p>
            <h2 className="text-2xl font-bold tracking-tight">
              {completed.status === "PENDING" ? "In review · Private" : completed.visibility === "PUBLIC" ? "Public in Explore" :
                "Imported · " + visibilityOptions[completed.visibility].label}
            </h2>
            <p className="text-sm leading-6">
              {completed.status === "PENDING" ? <>We’re verifying the publisher. Your page stays private even after approval.
                {" "}You can then change visibility in your project.</> : <>
                {visibilityOptions[completed.visibility].details}
                {completed.visibility === "PRIVATE" && " Invite testers in your project."}
                {completed.visibility === "UNLISTED" && " Copy the link in your project."}
              </>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link className={buttonVariants()} href={"/builder/apps/" + encodeURIComponent(fixedProject?.slug ?? completed.slug)}>Open project <ArrowRight size={16} /></Link>
            {/* Reload project slots and links, even when already on /builder/import. */}
            {!fixedProject && <a className={buttonVariants({ variant: "outline" })} href="/builder/import">Import another app</a>}
          </div>
          <Link href="/builder" className="inline-flex items-center gap-2 text-sm font-semibold text-brand hover:underline">Back to My apps</Link>
        </> : !results ? <>
          <Wallet className="size-8 text-brand" />
          <h2 className="text-2xl font-bold tracking-tight">Use your publisher wallet</h2>
          {handoff && <div className="space-y-2 rounded-xl bg-brand-soft p-4 text-sm">
            <p className="font-semibold">Set up feedback for <span className="break-all">{handoff.packageName}</span></p>
            <p>Distribution on Dapport stays unchanged.</p>
            <Link href="/builder/import" className="font-semibold text-brand hover:underline">Choose a different app</Link>
          </div>}
          <p className="text-sm leading-6 text-muted-foreground">Connect to find your Solana dApp Store apps automatically.</p>
          {wallet && <p className="break-all font-mono text-xs">{wallet}</p>}
          <div className="flex flex-wrap items-center gap-2">{wallet && find}<WalletConnectButton disabled={!!busy} /></div>
        </> : !app ? <>
          <h2 className="text-xl font-bold">{results.apps.length ? "Choose an app" : "No apps found"}</h2>
          <p className="text-sm text-muted-foreground">Publisher wallet <span className="font-mono">{short(wallet!)}</span></p>
          {!results.apps.length && <p className="text-sm leading-6">
            {fixedProject?.androidPackageName && "No app matches this project's package. "}
            Check your wallet or use More options to find an app.</p>}
          <div className="grid gap-3">
            {results.apps.map(item => <button key={item.appMint} type="button" disabled={!!busy} onClick={() => choose(item)}
              className="flex min-w-0 items-center gap-4 rounded-xl border border-border p-4 text-left hover:border-brand hover:bg-brand-soft">
              <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-linear-to-br from-brand-soft to-muted text-xl font-bold text-brand">
                {Array.from(item.name)[0]}
              </span>
              <span className="min-w-0 flex-1 break-words"><strong>{item.name}</strong>
                <span className="mt-1 block break-all text-xs text-muted-foreground">{item.packageName}</span></span>
              <ChevronRight className="size-5 shrink-0" />
            </button>)}
          </div>
          <details className="border-t border-border pt-4 text-sm">
            <summary className="cursor-pointer font-semibold text-brand">More options</summary>
            {results.partial && <p className="mt-3 text-muted-foreground">Missing an app? Check App Collection in the Publisher Portal.</p>}
            <form onSubmit={event => {
              event.preventDefault();
              const mint = String(new FormData(event.currentTarget).get("mint")).trim();
              if (mint) void search(mint);
            }} className="mt-4 grid gap-2">
              <label htmlFor="mint" className="font-semibold">Find by App NFT address</label>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                <Input id="mint" name="mint" required maxLength={44} placeholder="App mint address" disabled={!!busy} />
                <Button className="whitespace-nowrap px-4" variant="outline" type="submit" disabled={!!busy}>Look up</Button>
              </div>
            </form>
          </details>
        </> : <>
          <div className="min-w-0 space-y-2 break-words">
            <h2 className="text-2xl font-bold tracking-tight">{review?.name ?? app.name}</h2>
            <p className="break-all font-mono text-xs text-brand">{app.packageName}</p>
            {(app.description || review?.description) && <p className="text-sm leading-6 text-muted-foreground">{review?.name ? review.description : app.description}</p>}
          </div>
          {destination?.issue ? <p role="alert" className="text-sm">{destination.issue}</p> : review ? <>
            <div className="space-y-3 rounded-xl bg-muted/60 p-4 text-sm">
              <p>{project ? <>Link to <strong>{project.name}</strong>. Your profile and beta builds stay unchanged.</> :
                "Create one project with the Store name, description and package."}</p>
              <p><strong>{visibilityOptions[review.visibility].label}</strong>. {visibilityOptions[review.visibility].details}</p>
              <details className="space-y-2 text-xs text-muted-foreground">
                <summary className="cursor-pointer font-semibold">Publisher wallet: {short(wallet!)}</summary>
                <p className="break-all">Wallet: {wallet}</p>
                <p className="break-all">App NFT: {app.appMint}</p>
              </details>
            </div>
            <p className="text-sm leading-6">Sign a message to verify you manage this app and import its Store listing.</p>
            {review.visibility !== visibility && <p role="alert">Explore is no longer available. Go back to Destination to review visibility.</p>}
            <Button disabled={!!busy || !signMessage || review.visibility !== visibility || review.projectId !== projectId} onClick={submit}><Fingerprint size={18} />Sign and submit</Button>
          </> : destination?.linked ? <>
            <p>This app is already {destination.linked.storeLink?.status === "PENDING" ? "in review" : "linked"}.</p>
            <Link className={buttonVariants()} href={"/builder/apps/" + destination.linked.slug}>Open project</Link>
          </> : destination && (destination.canCreate || destination.choices.length) ? <>
            {!fixedProject && <fieldset disabled={!!busy} className="grid gap-2">
              <legend className="mb-3 text-sm font-bold">Where should this app go?</legend>
              {[...(destination.canCreate ? [{ id: "new", name: "Create a new project" }] : []), ...destination.choices].map(item =>
                <label key={item.id} className="flex cursor-pointer items-center gap-3 rounded-xl border border-border p-4 text-sm has-checked:border-brand has-checked:bg-brand-soft">
                  <input type="radio" name="target" checked={target === item.id} onChange={() => setTarget(item.id)} />
                  <span className="min-w-0 break-words"><strong>{item.name}</strong>
                    <span className="mt-1 block text-xs text-muted-foreground">{item.id === "new" ? "Uses one project slot." : "Keeps the profile and builds."}</span></span>
                </label>)}
            </fieldset>}
            <VisibilityOptions allowPublic={allowPublic} disabled={!!busy} value={visibility} onChange={setSelection} />
            <Button onClick={prepare} disabled={!!busy || projectId === undefined || !signMessage}>Review import <ArrowRight size={16} /></Button>
          </> : <p className="text-sm">{destination?.inTrash ? "Restore this project from trash first." :
            destination?.hasMatch ? "Your matching project cannot accept this link. Check its current Store connection." : "Your project quota is full."}
            {" "}<Link href={destination?.inTrash || !destination?.hasMatch ? "/builder/trash" : "/builder"} className="text-brand underline">Review projects</Link></p>}
        </>}
        {wallet && !signMessage && !completed && <p role="alert">This wallet cannot sign messages. Connect a different wallet.</p>}
        {busy && <p role="status" className="flex items-center gap-2 text-sm text-brand"><Loader2 className="size-4 animate-spin" />{busy}</p>}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </div>
    </div>
    <aside className="space-y-3 rounded-2xl border border-border bg-linear-to-br from-brand-soft to-transparent p-5 text-sm leading-6">
      <ShieldCheck className="size-6 text-brand" />
      <h2 className="font-bold">Feedback only</h2>
      <p>No transaction or payment. You keep control of distribution.</p>
      <p>Existing conversations stay available and private. No visibility setting grants access to a beta APK.</p>
      <p className="text-muted-foreground">We won’t upload your APK, publish a beta or list your app on Dapport.</p>
      {!completed && <Link href="/builder" className="inline-flex items-center gap-2 font-semibold text-brand hover:underline">Back to My apps</Link>}
    </aside>
  </div>;
}
