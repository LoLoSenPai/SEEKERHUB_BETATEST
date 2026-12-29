"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, KeyRound, LoaderCircle, ShieldCheck } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import { permissions, type Permission } from "./permissions";

type App = { id: string; name: string };
const field = "mt-1.5 block h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-sm text-foreground";

async function submit(endpoint: "decide" | "connections", input: unknown, method = "POST") {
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

export function NewConnection({ apps }: { apps: App[] }) {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [project, setProject] = useState(apps.length === 1 ? apps[0].id : "");
  const [feedback, setFeedback] = useState(true);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      const result = await submit("connections", {
        name: form.get("name"), days: Number(form.get("days")), projectId: project === "*" ? null : project,
        scopes: form.getAll("scopes"),
      });
      setToken(result.token);
      router.refresh();
    } catch (error) { setError(errorMessage(error)); }
    finally { setBusy(false); }
  }
  if (token) return <div className="grid gap-4 rounded-xl border border-brand/40 bg-brand-soft p-5 text-sm">
    <h2 className="text-xl font-bold">Your token is ready</h2>
    <p>Set <code>SEEKERHUB_TOKEN</code> in your MCP client now. This token is only shown once. Never paste it into a chat or commit it to Git.</p>
    <input aria-label="Connection token" type="password" autoComplete="off" readOnly value={token} onFocus={event => event.target.select()} className={field} />
    <div className="flex flex-wrap gap-3"><CopyText value={token} label="Copy token" />
      <Button size="sm" onClick={() => setToken("")}>Done</Button>
    </div>
  </div>;

  function option(scope: Permission) {
    const depends = scope === "screenshots" || scope === "replies";
    return <label key={scope} className="flex cursor-pointer items-start gap-2.5 py-1.5 has-disabled:cursor-default has-disabled:opacity-55">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-brand" name="scopes" value={scope}
        defaultChecked={scope === "feedback"} disabled={depends && !feedback}
        onChange={scope === "feedback" ? event => setFeedback(event.target.checked) : undefined} />
      {permissions[scope]}
    </label>;
  }
  return <form onSubmit={create} className="min-w-0 rounded-xl border border-border bg-card p-5 sm:p-6">
    <h2 className="flex items-center gap-2 text-xl font-bold"><KeyRound size={20} className="text-brand" /> New connection</h2>
    <fieldset disabled={busy} className="mt-5 grid min-w-0 gap-4 text-sm">
      <label>Connection name<input className={field} name="name" placeholder="Codex on my laptop" required maxLength={64} /></label>
      <div className="grid min-w-0 gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">
        <label className="min-w-0">App access<select required className={field} value={project} onChange={event => setProject(event.target.value)}>
          <option value="" disabled>Choose an app</option>
          {apps.map(app => <option key={app.id} value={app.id}>{app.name}</option>)}
          <option value="*">All current and future apps</option>
        </select></label>
        <label>Expires in<select name="days" className={field} defaultValue="7">
          {[1, 7, 30, 90].map(days => <option key={days} value={days}>{days} day{days > 1 ? "s" : ""}</option>)}
        </select></label>
      </div>
      {project === "*" && <label className="flex gap-2"><input type="checkbox" required className="accent-brand" />I understand this includes all apps, even ones I create later.</label>}
      <div className="border-t border-border pt-4">
        <h3 className="font-semibold">Read access</h3>
        <p className="mb-2 mt-1 text-muted-foreground">App names, builds and analytics are included. Your AI provider can process any data you share.</p>
        {option("feedback")}
        {option("screenshots")}
      </div>
      <details className="group border-y border-border py-3">
        <summary className="cursor-pointer font-semibold">Optional tools · uploads and proposals</summary>
        <div className="mt-3 rounded-lg bg-surface p-3">
          <h3 className="font-semibold">Takes effect immediately</h3>
          <p className="my-1 text-xs leading-5 text-muted-foreground">Uploads use storage. Profile images may be visible to existing testers. Keep signing keys outside the upload folder.</p>
          {option("builds")}{option("images")}
        </div>
        <h3 className="mt-4 flex items-center gap-2 font-semibold"><ShieldCheck size={16} className="text-brand" /> Requires your approval here</h3>
        <p className="mb-1 mt-1 text-xs text-muted-foreground">Creating an app also requires access to all apps.</p>
        {option("profile")}{option("private")}{option("open")}{option("invites")}{option("replies")}
      </details>
      <Failure error={error} />
      <Button type="submit">{busy && <LoaderCircle className="size-4 animate-spin" />}Create token</Button>
    </fieldset>
  </form>;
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
