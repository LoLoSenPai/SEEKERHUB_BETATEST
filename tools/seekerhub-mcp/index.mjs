#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.mjs";

try {
  await createServer(process.env).connect(new StdioServerTransport());
} catch {
  console.error("SeekerHub MCP could not start. Check SEEKERHUB_TOKEN and SEEKERHUB_URL.");
  process.exitCode = 1;
}
