"use client";

import { useId, useState } from "react";
import { Check, Copy, Sparkles } from "lucide-react";
import { Button } from "@/src/components/ui/button";

const assistants = ["Codex", "Claude Code", "Cursor", "Other"] as const;
export type Assistant = (typeof assistants)[number];

type SetupOptions = { assistant: Assistant; uploads: boolean; store?: boolean };

const version = "v0.4.0";
const storeGuide = "For Store feedback, check that the connector includes list_store_apps.";
const install = [
  `git clone --depth 1 --branch ${version} https://github.com/LoLoSenPai/seekerhub-mcp.git`,
  "npm ci --prefix seekerhub-mcp --ignore-scripts",
  "node -p \"require('node:fs').realpathSync('seekerhub-mcp/index.mjs')\"",
].join("\n");

const destinations = {
  Codex: "Merge into ~/.codex/config.toml. Update any existing seekerhub entry.",
  "Claude Code": "Merge into .mcp.json at the project root. Keep this local file out of Git.",
  Cursor: "Merge into .cursor/mcp.json at the project root. Keep this local file out of Git.",
  Other: "Add a local stdio server in your MCP settings. Enter the fields separately and forward the named variables.",
};

export function AssistantPicker({ value, onChange }: { value: Assistant; onChange: (value: Assistant) => void }) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-semibold">Your AI assistant</legend>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-2">
        {assistants.map(assistant => (
          <label key={assistant} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium hover:border-brand has-checked:border-brand has-checked:bg-brand-soft has-checked:text-brand">
            <input type="radio" name={name} value={assistant} checked={value === assistant}
              onChange={() => onChange(assistant)} className="size-4 shrink-0 accent-brand" />
            {assistant}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function entryPoint(input: string) {
  // Explorer's "Copy as path" includes quotes. Forward slashes also work with Node on Windows.
  const path = input.trim().replace(/^(["'])(.*)\1$/, "$2").replace(/\\/g, "/");
  if (!/^(?:[a-z]:\/|\/(?!\/)|\/\/[^/]+\/[^/]+\/)/i.test(path) ||
      /[\p{Cc}"<>]|\$\{/u.test(path) || path.split("/").includes("..")) return null;
  const folder = path.replace(/\/+$/, "");
  if (!folder || /^[a-z]:$/i.test(folder)) return null;
  if (folder.endsWith("/index.mjs")) return folder;
  return folder.endsWith(".mjs") ? null : folder + "/index.mjs";
}

export function setupConfig({ assistant, uploads }: SetupOptions, input: string) {
  const script = entryPoint(input);
  if (!script) return null;
  const variables = uploads ? ["SEEKERHUB_TOKEN", "SEEKERHUB_UPLOAD_DIR"] : ["SEEKERHUB_TOKEN"];
  if (assistant === "Codex") {
    return [
      "[mcp_servers.seekerhub]",
      'command = "node"',
      "args = " + JSON.stringify([script]),
      "env_vars = " + JSON.stringify(variables),
    ].join("\n");
  }
  if (assistant === "Other") {
    return ["Name: seekerhub", "Transport: stdio", "Command: node", "Argument: " + script,
      "Forward environment: " + variables.join(", ")].join("\n");
  }
  const prefix = assistant === "Cursor" ? "${env:" : "${";
  const env = Object.fromEntries(variables.map(name => [name, prefix + name + "}"]));
  const seekerhub = {
    ...(assistant === "Claude Code" && { type: "stdio" }),
    command: "node", args: [script], env,
  };
  return JSON.stringify({ mcpServers: { seekerhub } }, null, 2);
}

// Never interpolate the user's local path or any other free-form input into a chat prompt.
export function setupPrompt({ assistant, uploads, store }: SetupOptions) {
  const client = assistant === "Other" ? "my MCP client (ask which one)" : assistant;
  return [
    "Help me prepare the local SeekerHub MCP server for " + client + ". This is not permission to connect.",
    "Never request, read, display, store or create tokens. Do not inspect secrets, environment values or existing config files. I will set SEEKERHUB_TOKEN privately.",
    "Explain the steps and ask for my explicit approval of the folder and commands before running anything. " +
      `Reuse only a trusted ${version} checkout. Otherwise clone into a fresh folder. Never overwrite an existing installation.` +
      (store ? " " + storeGuide : "") +
      " Requires Git, Node.js 22+ and npm. Do not install prerequisites or change my profile.",
    install,
    "Prepare a snippet for review, not a live config. Use the actual absolute index.mjs path as the single argument to node. Forward only the environment names shown. " + destinations[assistant],
    setupConfig({ assistant, uploads }, "/absolute/path/seekerhub-mcp"),
    uploads && "SEEKERHUB_UPLOAD_DIR is optional. Only include it if I confirm a dedicated folder for approved files. Never inspect or upload files.",
    "Stop before writing client settings, starting the server, connecting, calling tools or contacting SeekerHub. Explain how I can apply the snippet, restart the client and explicitly request get_connection myself.",
  ].filter(Boolean).join("\n\n");
}

function CopySnippet({ label, text, primary = false }: { label: string; text: string | null; primary?: boolean }) {
  const [result, setResult] = useState<{ text: string; copied: boolean }>();
  const current = result?.text === text ? result : undefined;
  async function copy() {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setResult({ text, copied: true });
    } catch {
      setResult({ text, copied: false });
    }
  }
  const Icon = current?.copied ? Check : primary ? Sparkles : Copy;
  return (
    <div className="min-w-0">
      <Button type="button" variant={primary ? "primary" : "outline"} size="sm"
        className="h-auto min-h-11 max-w-full py-2" disabled={!text} onClick={copy}>
        <Icon size={16} aria-hidden="true" className="shrink-0" />
        {label}
      </Button>
      <span className="sr-only" role="status">{current?.copied ? label + ": copied to clipboard." : ""}</span>
      {current && !current.copied && (
        <div className="mt-2">
          <p role="status">Clipboard unavailable. Select and copy the text below.</p>
          <textarea aria-label={label} readOnly rows={5} value={text ?? ""} onFocus={event => event.target.select()}
            className="mt-1 block w-full min-w-0 rounded-lg border border-border bg-background p-2 font-mono text-xs" />
        </div>
      )}
    </div>
  );
}

export function SetupGuide({ assistant, uploads, store, existing = false }: SetupOptions & { existing?: boolean }) {
  const [path, setPath] = useState("");
  const [forwardUploads, setForwardUploads] = useState(false);
  const hint = useId();
  const config = setupConfig({ assistant, uploads: uploads && forwardUploads }, path);
  const invalid = !!path.trim() && !config;
  const client = assistant === "Other" ? "your MCP client" : assistant;

  return (
    <div className="grid min-w-0 gap-4 text-sm leading-6 [overflow-wrap:anywhere]">
      <div className="min-w-0 rounded-xl bg-brand-soft p-4">
        {store && <p className="mb-2 font-medium">{storeGuide}</p>}
        <CopySnippet primary label="Let my AI set this up" text={setupPrompt({ assistant, uploads, store })} />
        <p className="mt-2">Paste the copied prompt into {client}. It asks for approval first and leaves connection to you. Never paste your token into chat.</p>
      </div>
      <details className="min-w-0 rounded-xl border border-border bg-card px-3 py-3">
        <summary className="cursor-pointer font-semibold">Or set up manually</summary>
        <div className="mt-4 grid min-w-0 grid-cols-1 gap-2">
          <h3 className="font-medium">Get the connector · Git and Node.js 22+</h3>
          <p>Upgrading? Install <a className="text-brand underline" href={`https://github.com/LoLoSenPai/seekerhub-mcp/tree/${version}`}>{version}</a> in a fresh folder, update the path in your assistant and restart it.</p>
          <p className="mt-2 text-muted-foreground">Run one line at a time in the parent folder. The last line prints the path to paste below.</p>
          <pre className="my-2 whitespace-pre-wrap rounded-lg bg-surface p-3 text-xs leading-5">{install}</pre>
          <CopySnippet label="Copy commands" text={install} />
        <label className="mt-1 min-w-0 font-medium">
          Connector folder or index.mjs path
          <input type="text" autoComplete="off" spellCheck={false} value={path} onChange={event => setPath(event.target.value)}
            aria-describedby={hint} aria-invalid={invalid} placeholder="C:\Tools\seekerhub-mcp"
            className="mt-1 block h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-base font-normal sm:text-sm" />
        </label>
        <p id={hint} className={invalid ? "text-danger" : "text-muted-foreground"}>
          {invalid ? "Use a full path, not a command, variable or relative path." :
            "On Windows, right-click index.mjs and choose Copy as path. Quotes are fine."}
        </p>
        {uploads && (
          <label className="flex min-h-11 cursor-pointer items-start gap-2 py-2">
            <input type="checkbox" className="mt-1 size-4 shrink-0 accent-brand" checked={forwardUploads}
              onChange={event => setForwardUploads(event.target.checked)} />
            <span>Forward <code>SEEKERHUB_UPLOAD_DIR</code> (optional). Set it locally to a dedicated folder with approved files only, never signing keys.</span>
          </label>
        )}
        <p>Before saving, set <code>SEEKERHUB_TOKEN</code> privately in the environment used to launch {client}. Never put the value in the config file.</p>
        <p>{destinations[assistant]}</p>
        <CopySnippet label="Copy config" text={config} />
        {config && (
          <details className="min-w-0">
            <summary className="cursor-pointer font-medium text-brand">Preview config</summary>
            <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-surface p-3 text-xs leading-5">{config}</pre>
          </details>
        )}
        </div>
      </details>
      {existing && <div className="min-w-0 border-t border-border pt-3">
        <h3 className="font-semibold">When you’re ready to connect</h3>
        <p>Restart {client}, approve the SeekerHub server if prompted, then ask it to run <code>get_connection</code>.</p>
      </div>}
    </div>
  );
}
