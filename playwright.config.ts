import { defineConfig } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000";
const pair = process.env.REVIEW_STORE_PAIR === "true";
if (pair && (process.env.REVIEW_STORE_IMPORT !== "true" || !process.env.DAPPORT_ROOT ||
    baseURL !== "http://127.0.0.1:3100" || process.env.PLAYWRIGHT_REUSE_SERVER === "true")) {
  throw new Error("Run the paired test only in the isolated Store review environment with DAPPORT_ROOT.");
}
if (!["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname)) {
  throw new Error("E2E tests require a local disposable app, not a production URL.");
}

export default defineConfig({
  testDir: "./tests/e2e",
  ...(pair ? { testMatch: "**/store-pair.spec.ts" } : {}),
  workers: 1,
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  webServer: [{
    command: process.env.REVIEW_STORE_IMPORT === "true"
      ? "node tests/fixtures/store-import-server.mjs"
      : `npm run ${process.env.CI ? "start" : "dev"} -- --port ${new URL(baseURL).port || "3000"}`,
    url: baseURL,
    reuseExistingServer: process.env.PLAYWRIGHT_REUSE_SERVER === "true",
    timeout: 120_000,
  }, ...(pair ? [{
    command: "node tests/fixtures/dapport-server.mjs",
    url: "http://127.0.0.1:3183/api/v1/config",
    reuseExistingServer: false, timeout: 90_000,
  }] : [])],
});
