import { randomBytes, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import type { PrismaClient } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";

export function localEnvironment(baseURL?: string) {
  const { DATABASE_URL, S3_ENDPOINT, S3_BUCKET, BETTER_AUTH_URL, NEXT_PUBLIC_APP_URL } = process.env;
  if (process.env.RUN_INTEGRATION_TESTS !== "true" || !DATABASE_URL || !baseURL || !S3_ENDPOINT || !S3_BUCKET) {
    throw new Error("AI Connect requires an explicitly enabled local integration environment.");
  }
  if (![DATABASE_URL, baseURL, S3_ENDPOINT, BETTER_AUTH_URL, NEXT_PUBLIC_APP_URL].every(url => url && URL.canParse(url))) {
    throw new Error("Missing or invalid local test URL.");
  }
  const db = new URL(DATABASE_URL);
  const app = new URL(baseURL);
  const storage = new URL(S3_ENDPOINT);
  const loopback = (url: URL) => ["127.0.0.1", "localhost"].includes(url.hostname);
  const localHttp = (url: URL) => loopback(url) && url.protocol === "http:" && url.href === url.origin + "/";
  if (!loopback(db) || !["postgres:", "postgresql:"].includes(db.protocol) ||
      !/^\/[\w-]*test[\w-]*$/i.test(db.pathname) || db.search || db.hash ||
      !localHttp(app) || !localHttp(storage) ||
      [BETTER_AUTH_URL, NEXT_PUBLIC_APP_URL].some(url => !url || new URL(url).origin !== app.origin)) {
    throw new Error("Expected a disposable local test database, matching app/auth origins and local MinIO.");
  }
  return { databaseUrl: DATABASE_URL, origin: app.origin, storageOrigin: storage.origin, bucket: S3_BUCKET };
}

export async function localBrowser(context: BrowserContext, origin: string, ...companions: string[]) {
  const allowed = new Set([origin, ...companions]);
  for (const value of allowed) {
    const url = new URL(value);
    if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname) || url.origin !== value) {
      throw new Error("Only local browser origins are allowed.");
    }
  }
  const [a, b] = randomBytes(2);
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${a}.${b}` });
  await context.route("**/*", route => allowed.has(new URL(route.request().url()).origin)
    ? route.continue() : route.abort());
}

export async function createBuilder(prisma: PrismaClient, projectName: string) {
  const id = randomUUID();
  const email = `e2e-ai-${id}@example.test`;
  const password = `Review-${id}-password`;
  const slug = `e2e-ai-${id}`;
  const { id: userId } = await prisma.user.create({ data: {
    name: "E2E AI Builder", email, emailVerified: true, builderProfile: { create: { maxProjects: 2 } },
  } });
  await prisma.account.create({ data: {
    userId, accountId: userId, providerId: "credential", password: await hashPassword(password),
  } });
  const { id: projectId } = await prisma.appProject.create({ data: {
    ownerId: userId, name: projectName, publisherName: "Aster Labs", slug,
  } });
  return {
    id: userId, projectId, slug,
    async signIn(page: Page, returnTo = `/builder/apps/${slug}`) {
      await page.goto(`/sign-in?method=password&returnTo=${encodeURIComponent(returnTo)}`);
      await page.getByLabel("Email", { exact: true }).fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page).toHaveURL(url => url.pathname + url.search === returnTo, { timeout: 30_000 });
    },
  };
}

export async function confirmAction(page: Page, origin: string, actionId: string, reviewUrl: unknown,
  inspect?: () => Promise<void>, beforeConfirm?: () => Promise<void>) {
  const expected = `${origin}/builder/ai/${actionId}`;
  if (reviewUrl !== expected) throw new Error("Unexpected AI review URL");
  await page.goto(expected);
  const checked = page.getByLabel("I have reviewed this action");
  const confirm = page.getByRole("button", { name: "Confirm action" });
  await expect(checked).toBeVisible();
  await expect(checked).not.toBeChecked();
  await expect(confirm).toBeDisabled();
  await inspect?.();
  await checked.check();
  await expect(confirm).toBeEnabled();
  await beforeConfirm?.();
  const decision = page.waitForResponse(r =>
    r.url() === origin + "/api/builder/ai/decide" && r.request().method() === "POST");
  await confirm.click();
  expect((await decision).status()).toBe(200);
}

type Connection = { name: string; projectId: string | null; days: 1 | 7; includeStore?: true } & (
  { scopes: string[] } | { mode: "ASK" | "READ_ONLY" } | { mode: "FULL"; confirmFull: true }
);

export async function connectionToken(page: Page, origin: string, data: Connection): Promise<string> {
  const response = await page.request.post("/api/builder/ai/connections", {
    headers: { Origin: origin }, maxRedirects: 0, data,
  });
  try {
    expect(response.status()).toBe(200);
    const body = await response.json().catch(() => null);
    if (typeof body?.token !== "string" || !body.token) throw new Error("Missing AI connection token");
    return body.token;
  } finally {
    await response.dispose();
  }
}

export function createMcp(origin: string, uploadDir: string) {
  // Resolve only at test runtime: the Next.js build does not install this package's dependencies.
  const entry = path.resolve("tools/seekerhub-mcp/index.mjs");
  const requireMcp = createRequire(entry);
  const { Client } = requireMcp("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = requireMcp("@modelcontextprotocol/sdk/client/stdio.js");
  const client = new Client({ name: "seekerhub-playwright", version: "1.0.0" });

  async function invoke(name: string, args: Record<string, unknown>) {
    const result = await client.callTool({ name, arguments: args });
    // get_feedback appends a separate warning about untrusted content.
    const first = result.content?.[0];
    if (first?.type !== "text") throw new Error(`${name}: expected an MCP text result`);
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(first.text);
    } catch {
      throw new Error(`${name}: invalid MCP JSON`);
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(`${name}: invalid MCP result`);
    return { data, isError: result.isError === true };
  }

  async function call(name: string, args: Record<string, unknown>) {
    const { data, isError } = await invoke(name, args);
    if (isError) throw new Error(`${name}: ${errorCode(data)}`);
    return data;
  }

  return {
    connect: (token: string) => client.connect(new StdioClientTransport({
      command: process.execPath, args: [entry], stderr: "ignore",
      env: { SEEKERHUB_URL: origin, SEEKERHUB_TOKEN: token, SEEKERHUB_UPLOAD_DIR: uploadDir },
    })),
    close: () => client.close(),
    call,
    async storeImage(projectId: string, threadId: string) {
      const result = await client.callTool({ name: "get_store_feedback_screenshot", arguments: { projectId, threadId } });
      const [image, warning] = result.content;
      if (result.isError || image?.type !== "image" || image.mimeType !== "image/webp" || warning?.type !== "text") {
        throw new Error("Missing Store image or untrusted data notice");
      }
      return Buffer.from(image.data, "base64");
    },
    async stage(projectId: string, kind: "APK" | "ICON" | "SCREENSHOT", fileName: string, source: Buffer | string) {
      const reserved = await call("reserve_upload", { projectId, kind, fileName });
      const { relativeDir, filePath } = reserved;
      if (reserved.projectId !== projectId || reserved.kind !== kind ||
          typeof relativeDir !== "string" || !/^\.sh-[a-f0-9]{32}$/.test(relativeDir) ||
          !/^[a-z0-9_-]+\.(apk|png)$/i.test(fileName) || typeof filePath !== "string" ||
          filePath !== relativeDir + "/" + fileName) {
        throw new Error("Invalid MCP upload reservation");
      }
      const destination = path.join(uploadDir, filePath);
      if (typeof source === "string") await copyFile(source, destination, constants.COPYFILE_EXCL);
      else await writeFile(destination, source, { flag: "wx" });
      return filePath;
    },
    async expectDenied(name: string, args: Record<string, unknown>, ...codes: string[]) {
      const { data, isError } = await invoke(name, args);
      expect(isError, `${name} should be refused`).toBe(true);
      expect(codes, `${name} refusal`).toContain(errorCode(data));
    },
  };
}

// Never include arbitrary server text, tokens or signed URLs in failure output.
function errorCode(data: Record<string, unknown>) {
  return typeof data.code === "string" && /^[A-Z][A-Z0-9_]{1,79}$/.test(data.code) ? data.code : "UNKNOWN_ERROR";
}
