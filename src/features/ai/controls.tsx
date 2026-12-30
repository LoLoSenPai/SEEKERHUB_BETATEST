"use client";

import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, CircleCheck, Copy, Eye, KeyRound, LoaderCircle, MessageSquareLock, RefreshCw, Zap } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import { modes, type Mode } from "./permissions";
import { AssistantPicker, SetupGuide, type Assistant } from "./setup";
import { cn } from "@/src/lib/utils";

type App = { id: string; name: string };
const field = "mt-1.5 block h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-sm text-foreground";

async function submit(endpoint: "decide" | "connections" | "check", input: unknown, method = "POST") {
  const response = await fetch("/api/builder/ai/" + endpoint, {
    method, headers: { "content-type": "application/json" }, body: JSON.stringify(input),
    cache: "no-store", redirect: "error",
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Unable to complete the request.");
  return result;
}

function Failure({ error }: { error: string }) {
  return error ? <p role="alert" className="text-sm text-danger">{error}</p> : null;
}

function errorMessage(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError) ? error.message : "Check the connection status before trying again.";
}

export function CopyText({ value, label }: { value: string; label: string }) {
  const [result, setResult] = useState("");
  return <Button type="button" variant="outline" size="sm" onClick={async () => {
    try { await navigator.clipboard.writeText(value); setResult("Copied"); }
    catch { setResult("Select and copy manually"); }
  }}>{result === "Copied" ? <Check size={16} /> : <Copy size={16} />}<span aria-live="polite">{result || label}</span></Button>;
}

const cards = [
  { id: "READ_ONLY", icon: Eye, text: "Read builds, stats and tester feedback. No changes." },
  { id: "ASK", icon: MessageSquareLock, text: "Read freely. Ask you here before every upload, edit or publication." },
  { id: "FULL", icon: Zap, text: "Upload, publish, invite and reply without asking you again." },
] as const;

export function ExistingSetup({ uploads, storeEnabled, hasStore }: { uploads: boolean; storeEnabled: boolean; hasStore: boolean }) {
  const [assistant, setAssistant] = useState<Assistant>("Codex");
  return <>
    {storeEnabled && <p className="mt-2 rounded-lg bg-brand-soft px-3 py-2 text-sm leading-5">
      {hasStore ? "Store feedback and screenshots included." : "No Store access. Recreate this token for Store feedback and use the latest connector."}
    </p>}
    <details className="mt-2 text-sm">
    <summary className="cursor-pointer font-semibold text-brand">Setup instructions</summary>
    <div className="mt-4 grid min-w-0 grid-cols-1 gap-4">
      <AssistantPicker value={assistant} onChange={setAssistant} />
      <SetupGuide assistant={assistant} uploads={uploads} existing store={storeEnabled && hasStore} />
    </div>
    </details>
  </>;
}

function VerifyConnection({ id, onDone }: { id: string; onDone: () => void }) {
  const router = useRouter();
  const [status, setStatus] = useState<"waiting" | "checking" | "verified" | "retry">("waiting");
  const [error, setError] = useState("");
  useEffect(() => {
    if (status === "verified" || error) return;
    let active = true;
    const controller = new AbortController();
    async function check() {
      try {
        const { connected } = await submit("check", { id });
        if (!active) return;
        if (connected) {
          setStatus("verified");
          router.refresh();
        } else if (status === "checking") setStatus("retry");
      } catch (e) {
        if (active) { setStatus("retry"); setError(errorMessage(e)); }
      }
    }
    if (status === "checking") void check();
    else window.addEventListener("focus", check, { signal: controller.signal });
    return () => { active = false; controller.abort(); };
  }, [status, id, router, error]);
  return <div className="grid gap-3 border-t border-border pt-5">
    <h3 className="font-bold">Test your connection</h3>
    <p>Restart your assistant, then ask it to run <code>get_connection</code> on SeekerHub.</p>
    <div role="status" className="font-semibold">
      {status === "verified" ? <span className="flex items-center gap-2 text-success"><CircleCheck size={18} />Connected to SeekerHub</span>
      : status === "retry" && !error ? "Not connected yet. Check your token and server settings." : null}
    </div>
    <Failure error={error} />
    <div className="flex flex-wrap gap-3">
      {status !== "verified" && <Button disabled={status === "checking"} onClick={() => {setError(""); setStatus("checking");}}>
        {status === "checking" && <LoaderCircle size={16} className="animate-spin" />}Check connection
      </Button>}
      <Button variant={status === "verified" ? "primary" : "outline"} onClick={onDone}>
        {status === "verified" ? "Done" : "Finish later"}
      </Button>
    </div>
  </div>;
}

const storeWrites: Record<Mode, string> = {
  READ_ONLY: "No replies or retest requests.",
  ASK: "Store replies and retest requests need your approval.",
  FULL: "Your assistant can reply and request Store retests without approval.",
};

export function NewConnection({ apps, storeEnabled }: { apps: App[]; storeEnabled: boolean }) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const title = useRef<HTMLHeadingElement>(null);
  const [mode, setMode] = useState<Mode>("ASK");
  const [project, setProject] = useState(apps.length === 1 ? apps[0].id : apps.length === 0 ? "*" : "");
  const [days, setDays] = useState(7);
  const [assistant, setAssistant] = useState<Assistant>("Codex");
  const [name, setName] = useState("");
  const [issued, setIssued] = useState<{ token: string; id: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const all = project === "*";
  const label = all ? "All current and future apps" : apps.find(app => app.id === project)?.name;
  const full = mode === "FULL";

  function go(next: number) {
    setStep(next);
    setError("");
    requestAnimationFrame(() => title.current?.focus());
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!project || lock.current || step !== 1) return;
    lock.current = true;
    setBusy(true); setError("");
    try {
      const result = await submit("connections", {
        name: name.trim() || assistant, days, projectId: all ? null : project, mode,
        ...(full && { confirmFull: true }),
        ...(storeEnabled && { includeStore: true }),
      });
      setIssued({ token: result.token, id: result.id });
      go(2);
      router.refresh();
    } catch (error) { setError(errorMessage(error)); }
    finally { lock.current = false; setBusy(false); }
  }
  function finish() {
    if (!confirm("Have you saved your token? You won't be able to see it again.")) return;
    setIssued(null); setName(""); setMode("ASK"); setDays(7);
    setProject(apps.length === 1 ? apps[0].id : apps.length === 0 ? "*" : "");
    go(0);
    router.refresh();
  }
  return <section aria-label="New connection" className="min-w-0 rounded-2xl border border-border bg-card text-sm">
    <ol className="grid grid-cols-3 gap-3 rounded-t-2xl border-b border-border bg-gradient-to-r from-brand-soft to-card px-4 py-4 sm:px-6">
      {["Access", "Assistant", "Connect"].map((item, index) =>
        <li key={item} aria-current={index === step ? "step" : undefined} className={cn(
          "flex flex-col items-center gap-2 text-xs font-semibold sm:flex-row sm:text-sm",
          index > step ? "text-muted-foreground" : "text-brand",
        )}>
          <span className={cn("flex size-6 items-center justify-center rounded-full text-xs",
            index <= step ? "bg-brand text-background" : "border border-current")}>
            {index < step ? <Check size={14} /> : index + 1}
          </span>{item}
        </li>)}
    </ol>
    <div className="grid min-w-0 grid-cols-1 gap-5 p-4 sm:p-6">
      <h2 tabIndex={-1} ref={title} className="text-xl font-bold tracking-tight outline-none">
        {["What can your AI do?", "Choose your assistant", "Connect " + assistant][step]}
      </h2>
      {step === 0 && <form className="grid min-w-0 grid-cols-1 gap-5" onSubmit={event => {
        event.preventDefault(); if (label) go(1);
      }}>
        <fieldset className="grid min-w-0 gap-2.5">
          <legend className="sr-only">Access mode</legend>
          {cards.map(({ id, icon: Icon, text }) =>
            <label key={id} className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors focus-within:ring-2 focus-within:ring-ring sm:p-4",
              mode === id ? "border-brand bg-brand-soft/60" : "border-border hover:border-brand/60")}>
              <Icon size={20} className={cn("mt-0.5 shrink-0", mode === id ? "text-brand" : "text-muted-foreground")} />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline gap-x-2 font-bold">{modes[id]}
                  {id === "ASK" && <span className="font-medium text-xs text-brand">Recommended</span>}
                </span>
                <span className="mt-1 block leading-5 text-muted-foreground">{text}</span>
              </span>
              <input aria-label={modes[id]} type="radio" name="mode" className="mt-1 size-4 shrink-0 accent-brand"
                value={id} checked={mode === id} onChange={() => setMode(id)} />
            </label>)}
        </fieldset>
        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">
          <label className="min-w-0 font-semibold">App access<select required className={field} value={project} onChange={event => setProject(event.target.value)}>
            <option value="" disabled>Choose an app</option>
            {apps.map(app => <option key={app.id} value={app.id}>{app.name}</option>)}
            <option value="*">All current and future apps</option>
          </select></label>
          <label className="min-w-0 font-semibold">Expires in<select className={field} value={days} onChange={event => setDays(Number(event.target.value))}>
            {[1, 7, 30, 90].map(d => <option key={d} value={d}>{d} day{d > 1 ? "s" : ""}</option>)}
          </select></label>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          {storeEnabled ? "All modes share beta and Store feedback and screenshots for the apps you select. " + storeWrites[mode]
            : "All modes share tester feedback and screenshots with your assistant."} {all && mode !== "READ_ONLY" && "This also lets it create apps."}
        </p>
        <Button type="submit" className="sm:justify-self-end">Continue <ArrowRight size={16} /></Button>
      </form>}
      {step === 1 && <form className="grid min-w-0 grid-cols-1 gap-5" onSubmit={create}>
        <AssistantPicker value={assistant} onChange={setAssistant} />
        <label className="font-semibold">Connection name (optional)
          <input className={field} maxLength={64} placeholder={assistant} value={name} onChange={e => setName(e.target.value)} />
        </label>
        <div className={cn("grid gap-2 rounded-xl border p-4 leading-6 [overflow-wrap:anywhere]", full ? "border-brand bg-brand-soft" : "border-border bg-surface")}>
          <strong>{modes[mode]} · {days} {days === 1 ? "day" : "days"}</strong>
          <p><bdi>{label}</bdi></p>
          {storeEnabled && <p>Includes Store feedback and screenshots. {storeWrites[mode]}</p>}
          <p>{full ? "Anyone with this token can use every builder tool, including uploads, publishing, invitations and replies, without asking you first."
            : mode === "ASK" ? "Each change or file upload needs your approval on SeekerHub. Requests expire after 30 minutes."
            : "Your assistant can read analytics, reports and screenshots. It cannot change anything."}</p>
          {full && <p>Public submissions include your profile and images. First approval locks the APK signing key for future builds.</p>}
        </div>
        <Failure error={error} />
        <div className="flex flex-wrap justify-between gap-3">
          <Button type="button" disabled={busy} variant="ghost" onClick={() => go(0)}><ArrowLeft size={16} /> Back</Button>
          <Button type="submit" disabled={busy}>{busy && <LoaderCircle className="size-4 animate-spin" />}
            {full ? "Grant Full Access" : "Create token"}</Button>
        </div>
      </form>}
      {issued && step === 2 && <>
        <div className="grid min-w-0 grid-cols-1 gap-3 rounded-xl border border-brand/40 bg-brand-soft p-4">
          <h3 className="flex items-center gap-2 font-bold"><KeyRound size={17} />Your private token</h3>
          <p>Set <code>SEEKERHUB_TOKEN</code> locally. This is the only time you can copy it. Never paste it into a chat.</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <input aria-label="Connection token" type="password" autoComplete="off" readOnly value={issued.token} onFocus={event => event.target.select()} className={cn(field, "mt-0 h-10 w-32 flex-auto")} />
            <CopyText value={issued.token} label="Copy token" />
          </div>
        </div>
        <SetupGuide key={assistant} assistant={assistant} uploads={mode !== "READ_ONLY"} store={storeEnabled} />
        <VerifyConnection id={issued.id} onDone={finish} />
      </>}
    </div>
  </section>;
}

export function Refresh() {
  const router = useRouter();
  const [busy, start] = useTransition();
  return <Button variant="ghost" size="sm" aria-label="Refresh connections and activity" disabled={busy}
    onClick={() => start(() => router.refresh())}><RefreshCw size={16} className={busy ? "animate-spin" : ""} /></Button>;
}

export function Revoke({ id }: { id: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return <div>
    <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
      if (!confirm("Revoke this token and cancel its pending requests? This cannot be undone.")) return;
      setBusy(true);
      try { await submit("connections", { id }, "DELETE"); router.refresh(); }
      catch (error) { setError(errorMessage(error)); setBusy(false); }
    }}>{busy ? "Revoking..." : "Revoke"}</Button>
    <Failure error={error} />
  </div>;
}

export function Decision({ actionId, fingerprint, consent }: { actionId: string; fingerprint: string; consent: string }) {
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState("");
  async function decide(decision: string) {
    setBusy(true);
    try {
      const result = await submit("decide", { actionId, fingerprint, decision });
      window.location.assign(result.url);
    } catch (error) { setError(errorMessage(error)); setBusy(false); }
  }
  return <div className="grid gap-4">
    <label className="flex items-start gap-3 text-sm font-medium leading-6">
      <input type="checkbox" className="mt-1 size-4 shrink-0 accent-brand" disabled={busy}
        checked={checked} onChange={event => setChecked(event.target.checked)} />
      I have reviewed this action. {consent}
    </label>
    <Failure error={error} />
    <div className="flex flex-wrap gap-3">
      <Button disabled={!checked || busy} onClick={() => decide("approve")}>{busy && <LoaderCircle className="size-4 animate-spin" />}Confirm action</Button>
      <Button disabled={busy} variant="outline" onClick={() => decide("reject")}>Reject</Button>
    </div>
  </div>;
}
