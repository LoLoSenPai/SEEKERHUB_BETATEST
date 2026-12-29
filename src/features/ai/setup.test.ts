import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AssistantPicker, SetupGuide, setupConfig, setupPrompt, type Assistant } from "./setup";

const clients: Assistant[] = ["Codex", "Claude Code", "Cursor", "Other"];
const windows = '"D:\\My tools\\seekerhub-mcp\\index.mjs"';

describe("SeekerHub MCP setup", () => {
  it("uses a single absolute argument and forwards names only in Codex", () => {
    const config = setupConfig({ assistant: "Codex", uploads: true }, windows);
    expect(config).toBe([
      "[mcp_servers.seekerhub]",
      'command = "node"',
      'args = ["D:/My tools/seekerhub-mcp/index.mjs"]',
      'env_vars = ["SEEKERHUB_TOKEN","SEEKERHUB_UPLOAD_DIR"]',
    ].join("\n"));
  });

  it.each(["Claude Code", "Cursor"] as const)("formats %s JSON with client-specific references", assistant => {
    const config = setupConfig({ assistant, uploads: true }, "  'C:\\Dev Tools\\seekerhub-mcp\\'  ");
    const cursor = assistant === "Cursor";
    expect(JSON.parse(config!)).toEqual({ mcpServers: { seekerhub: {
      ...(cursor ? {} : { type: "stdio" }),
      command: "node",
      args: ["C:/Dev Tools/seekerhub-mcp/index.mjs"],
      env: {
        SEEKERHUB_TOKEN: cursor ? "${env:SEEKERHUB_TOKEN}" : "${SEEKERHUB_TOKEN}",
        SEEKERHUB_UPLOAD_DIR: cursor ? "${env:SEEKERHUB_UPLOAD_DIR}" : "${SEEKERHUB_UPLOAD_DIR}",
      },
    } } });
  });

  it("provides individual fields for other stdio clients", () => {
    const config = setupConfig({ assistant: "Other", uploads: false }, "/opt/My MCP/");
    expect(config).toContain("Transport: stdio\nCommand: node\nArgument: /opt/My MCP/index.mjs\nForward environment: SEEKERHUB_TOKEN");
  });

  it.each(["", "/", "C:\\", "C:relative", "~/mcp", "node /tmp/index.mjs", "https://example.org",
    "/tmp/../other", "/tmp/file.mjs", "/tmp/\ncmd", "/tmp/${env:NAME}", "C:\\<user>\\mcp"])("rejects %j", path => {
    expect(setupConfig({ assistant: "Codex", uploads: false }, path)).toBeNull();
  });

  it.each(clients)("keeps uploads optional and uses the pinned standalone project for %s", assistant => {
    const options = { assistant, uploads: false };
    const config = setupConfig(options, "/Users/Jo/My tools/index.mjs");
    expect(config).toContain("/Users/Jo/My tools/index.mjs");
    expect(config).not.toContain("SEEKERHUB_UPLOAD_DIR");
    const prompt = setupPrompt(options);
    expect(prompt).not.toContain("SEEKERHUB_UPLOAD_DIR");
    expect(prompt).toContain("git clone --depth 1 --branch v0.2.0 https://github.com/LoLoSenPai/seekerhub-mcp.git");
    expect(prompt).toContain("npm ci --prefix seekerhub-mcp --ignore-scripts");
    expect(prompt).toContain("Never request, read, display, store or create tokens");
    expect(prompt).toContain("explicit approval");
    expect(prompt).toContain("Stop before writing client settings, starting the server, connecting, calling tools");
    expect(prompt).toContain("get_connection");
    expect(setupPrompt({ assistant, uploads: true })).toContain("SEEKERHUB_UPLOAD_DIR is optional");
  });

  it("renders a controlled group of four named radios", () => {
    const html = renderToStaticMarkup(createElement(AssistantPicker, { value: "Cursor", onChange: () => {} }));
    expect(html.match(/type="radio"/g)).toHaveLength(4);
    expect(html.match(/checked=""/g)).toHaveLength(1);
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="Cursor"/);
    for (const client of clients) expect(html).toContain('value="' + client + '"');
  });

  it("does not ask for a secret or guess a path on first render", () => {
    const guide = (uploads: boolean) => renderToStaticMarkup(createElement(SetupGuide, { assistant: "Codex", uploads }));
    const html = guide(false);
    expect(html.match(/<input /g)).toHaveLength(1);
    expect(html).toContain('type="text"');
    expect(html).toContain("Let my AI set this up");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[^]*?Copy config/);
    expect(html).not.toContain("SEEKERHUB_UPLOAD_DIR");
    expect(html).not.toContain("<details open");
    expect(guide(true)).toContain('type="checkbox"');
  });
});
