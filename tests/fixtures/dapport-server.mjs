// Companion to the isolated SeekerHub Playwright server. Never load a remote catalogue.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";

if (process.env.REVIEW_STORE_PAIR !== "true" || process.env.RUN_INTEGRATION_TESTS !== "true" ||
    process.env.PLAYWRIGHT_BASE_URL !== "http://127.0.0.1:3100" || !process.env.DAPPORT_ROOT ||
    process.env.DATABASE_URL !== "postgresql://postgres:pilot-only-dapport@127.0.0.1:5449/seekerhub_phase8_migrations_test") {
  throw new Error("Use with-review-env on the disposable paired test databases only.");
}

const dir = resolve(process.env.DAPPORT_ROOT, "apps/web");
const requireWeb = createRequire(join(dir, "package.json"));
if (requireWeb("./package.json").name !== "@hub/web") throw new Error("Expected a Dapport checkout");
process.chdir(dir);
const db = "postgresql://postgres:pilot-only-dapport@127.0.0.1:5449/postgres";
Object.assign(process.env, {
  APP_ENV: "local", HUB_ORIGIN: "http://127.0.0.1:3183", DATABASE_URL: db, DIRECT_DATABASE_URL: db,
  ALLOWED_PREVIEW_APP_MINTS: "6ScDRj49NramqEAzXyEWg1h2rPBMthEUgbeNkpFEDEDu",
  RELEASE_PUBLICATION_GATE: "device_only_preview", SOLANA_NETWORK: "mainnet-beta", CONSENT_TERMS_VERSION: "dev-1",
  SESSION_PEPPER: randomBytes(32).toString("hex"), CRON_SECRET: randomBytes(32).toString("hex"),
  HELIUS_API_KEY: "offline-fixture", ADMIN_WALLETS: "", SEEKERHUB_VERIFICATION_ENABLED: "false",
  SEEKERHUB_BRIDGE_ENABLED: "true", SEEKERHUB_LOCAL_PORT: "3100", NEXT_TELEMETRY_DISABLED: "1",
});
if (process.argv[2] === "--build") {
  const build = spawnSync(process.execPath, [requireWeb.resolve("next/dist/bin/next"), "build"], { stdio: "inherit" });
  process.exit(build.status ?? 1);
}
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.origin !== "http://127.0.0.1:3100" || url.pathname !== "/api/store-feedback/page" ||
      request.method !== "GET" || request.headers.has("authorization") || request.headers.has("cookie")) {
    throw new Error("Only the local, public feedback lookup is allowed.");
  }
  return realFetch(request, { redirect: "error" });
};
const server = requireWeb("next")({ dev: false, dir, hostname: "127.0.0.1", port: 3183 });
await server.prepare();
createServer(server.getRequestHandler()).listen(3183, "127.0.0.1");
