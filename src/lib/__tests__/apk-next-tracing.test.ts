import { readFile } from "node:fs/promises";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { normalize } from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";

describe("APK native worker deployment includes", () => {
  it.each(["/api/uploads/releases/[sessionId]/finalize", "/api/releases/[releaseId]/visibility"])(
    "covers the complete installed worker dependency closure on %s", async path => {
    const require = createRequire(import.meta.url);
    const picomatch = require("next/dist/compiled/picomatch");
    const { nodeFileTrace } = require("next/dist/compiled/@vercel/nft");
    const entry = normalize("src/lib/apk-worker.ts");
    const trace = await nodeFileTrace([entry], {
      base: process.cwd(), processCwd: process.cwd(),
      async readFile(path: string) {
        try {
          const source = await readFile(path, "utf8");
          return path.endsWith(".ts") ? stripTypeScriptTypes(source) : source;
        } catch (error) {
          if (["ENOENT", "EISDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
          throw error;
        }
      },
    });
    expect([...trace.warnings]).toEqual([]);
    const includes = Object.entries(nextConfig.outputFileTracingIncludes ?? {})
      .filter(([route]) => picomatch(route)(path))
      .flatMap(([, patterns]) => patterns.map((pattern) => pattern.replace(/^\.\//, "")));
    expect(includes.length).toBeGreaterThan(0);
    const signer = normalize("src/lib/apk-signer.mjs");
    expect(trace.fileList.has(normalize("src/lib/apk-manifest-worker.cjs"))).toBe(true);
    // The signer must be traced directly from the route's fs access, not just bundled into CJS.
    expect(trace.reasons.get(signer)?.parents.has(entry)).toBe(true);
    for (const dependency of trace.fileList as Set<string>) {
      // NFT adds the project package.json for the TS entry's module type.
      if (dependency === entry || dependency === signer || dependency === "package.json") continue;
      expect(includes.some((pattern) => picomatch(pattern)(dependency.replaceAll("\\", "/"))), dependency).toBe(true);
    }
  });
});
