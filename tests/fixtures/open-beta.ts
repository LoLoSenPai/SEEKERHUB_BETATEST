import { randomBytes } from "node:crypto";
import { S3Client } from "@aws-sdk/client-s3";
import type { Browser, BrowserContext } from "@playwright/test";

export function reviewEnvironment() {
  const { DATABASE_URL, NEXT_PUBLIC_APP_URL, BETTER_AUTH_URL, S3_ENDPOINT, S3_BUCKET } = process.env;
  if (process.env.RUN_INTEGRATION_TESTS !== "true" || process.env.PUBLIC_BETAS_ENABLED !== "true" ||
      !DATABASE_URL || !NEXT_PUBLIC_APP_URL || !BETTER_AUTH_URL || !S3_ENDPOINT || !S3_BUCKET ||
      process.env.S3_FORCE_PATH_STYLE !== "true") {
    throw new Error("Open publication requires explicitly enabled local integration tests, betas and path-style MinIO.");
  }
  const db = new URL(DATABASE_URL);
  const app = new URL(NEXT_PUBLIC_APP_URL);
  const auth = new URL(BETTER_AUTH_URL);
  const server = new URL(process.env.PLAYWRIGHT_BASE_URL || NEXT_PUBLIC_APP_URL);
  const storage = new URL(S3_ENDPOINT);
  const loopback = (url: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const localOrigin = (url: URL) => loopback(url) && url.pathname === "/" &&
    !url.username && !url.password && !url.search && !url.hash;
  if (!["postgresql:", "postgres:"].includes(db.protocol) || !loopback(db) || !db.pathname.toLowerCase().includes("test") ||
      [...db.searchParams.keys()].some(key => key !== "schema") ||
      ![app, auth, server].every(url => localOrigin(url) && url.protocol === "http:" && url.origin === app.origin) ||
      !localOrigin(storage) || !["http:", "https:"].includes(storage.protocol)) {
    throw new Error("Use a loopback test database, matching local app/auth origins and local MinIO only.");
  }
  return { databaseUrl: DATABASE_URL, baseUrl: app.origin, storageOrigin: storage.origin, bucket: S3_BUCKET };
}

export function reviewStorage() {
  const { storageOrigin } = reviewEnvironment();
  const { S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_REGION } = process.env;
  if (!S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY || !S3_REGION) throw new Error("Missing local MinIO options.");
  return new S3Client({
    endpoint: storageOrigin, forcePathStyle: true, region: S3_REGION,
    credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
  });
}

export async function reviewPage(browser: Browser, contexts: BrowserContext[], errors: string[]) {
  const { baseUrl, storageOrigin } = reviewEnvironment();
  const [a, b] = randomBytes(2);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, timezoneId: "UTC", locale: "en-US", serviceWorkers: "block",
    extraHTTPHeaders: { "x-forwarded-for": `198.18.${a}.${b}` },
  });
  contexts.push(context);
  await context.route("**/*", route => {
    const { origin } = new URL(route.request().url());
    return origin === baseUrl || origin === storageOrigin ? route.continue() : route.abort("blockedbyclient");
  });
  await context.routeWebSocket(url => url.origin !== baseUrl.replace(/^http:/, "ws:"), socket => socket.close());
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error" && /hydrat(?:ion|ed|e)|server.rendered/i.test(message.text())) errors.push(message.text());
  });
  return page;
}
