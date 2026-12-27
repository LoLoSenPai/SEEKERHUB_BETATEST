import { beforeEach, expect, it, vi } from "vitest";
import { submitSiteFeedback } from "./submit";

const mocks = vi.hoisted(() => ({
  session: vi.fn(), upsert: vi.fn(), create: vi.fn(), transaction: vi.fn(),
  queue: vi.fn(), schedule: vi.fn(), log: vi.fn(),
}));
vi.mock("@/src/lib/db", () => ({
  prisma: { rateLimitBucket: { upsert: mocks.upsert }, $transaction: mocks.transaction },
}));
vi.mock("@/src/lib/env", () => ({
  getServerEnv: () => ({ BETTER_AUTH_URL: "https://hub.example.test", RATE_LIMIT_SALT: "test-salt" }),
}));
vi.mock("@/src/lib/auth", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("@/src/lib/logger", () => ({ logger: { error: mocks.log } }));
function submit(request: Request) {
  return submitSiteFeedback(request, { queueNotification: mocks.queue, scheduleNotifications: mocks.schedule });
}

const origin = "https://hub.example.test";
const message = "The navigation menu stays open.";
const valid = { category: "BUG", message: "  " + message + "  " };
const tx = { siteFeedback: { create: mocks.create } };
const account = { id: "member", email: "private@example.test", emailVerified: true, isAnonymous: false };

function post(input: unknown = valid, headers: Record<string, string> = {}) {
  return submit(new Request(origin + "/api/site-feedback", {
    method: "POST",
    headers: { origin, "content-type": "application/json", "x-forwarded-for": "192.0.2.7", ...headers },
    body: typeof input === "string" ? input : JSON.stringify(input),
  }));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.upsert.mockResolvedValue({ count: 1 });
  mocks.session.mockResolvedValue(null);
  mocks.create.mockResolvedValue({ id: "internal" });
  mocks.transaction.mockImplementation(async work => work(tx));
});

it("queues only an opaque reference inside the visitor transaction and schedules after commit", async () => {
  const order: string[] = [];
  mocks.transaction.mockImplementation(async work => {
    await work(tx);
    order.push("commit");
  });
  mocks.queue.mockImplementation(async () => { await Promise.resolve(); order.push("queued"); });
  mocks.schedule.mockImplementation(() => order.push("scheduled"));
  const response = await post({ ...valid, mayContact: true });
  expect(response.status).toBe(201);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual({ ok: true });
  expect(mocks.create).toHaveBeenCalledWith({
    data: { category: "BUG", message, userId: null, mayContact: false }, select: { id: true },
  });
  expect(mocks.queue).toHaveBeenCalledWith(tx, { kind: "SITE_FEEDBACK", subjectId: "internal" });
  expect(order).toEqual(["queued", "commit", "scheduled"]);
});

it.each([
  [account, true, true],
  [account, false, false],
  [{ ...account, id: "guest", isAnonymous: true }, true, false],
  [{ ...account, emailVerified: false }, true, false],
  [{ ...account, email: "wallet-1@SEEKERHUB.LOCAL" }, true, false],
] as const)("keeps the session identity and checks consent for %o / %s", async (user, mayContact, allowed) => {
  mocks.session.mockResolvedValue({ user });
  expect((await post({ ...valid, category: "IDEA", mayContact, website: "" })).status).toBe(201);
  expect(mocks.create.mock.calls[0][0].data).toEqual({ category: "IDEA", message, userId: user.id, mayContact: allowed });
  expect(mocks.upsert.mock.calls.map(([args]) => args.create.action)).toEqual(["site-feedback.ip", "site-feedback.user"]);
});

it("rejects foreign, missing or conflicting origins before storage or authentication", async () => {
  for (const origin of ["https://other.example.test", "", "null"]) {
    expect((await post(valid, { origin })).status).toBe(403);
  }
  expect((await post(valid, { "sec-fetch-site": "cross-site" })).status).toBe(403);
  expect(mocks.upsert).not.toHaveBeenCalled();
  expect(mocks.session).not.toHaveBeenCalled();
});

it("uses the salted IP bucket before parsing, including for signed-in accounts", async () => {
  mocks.session.mockResolvedValue({ user: account });
  mocks.upsert.mockResolvedValue({ count: 4 });
  expect((await post("not json")).status).toBe(429);
  const bucket = mocks.upsert.mock.calls[0][0];
  expect(bucket.create.action).toBe("site-feedback.ip");
  expect(bucket.create.keyHash).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.stringify(bucket)).not.toContain("192.0.2.7");
  expect(mocks.session).not.toHaveBeenCalled();
  expect(mocks.transaction).not.toHaveBeenCalled();
});

it("also enforces the account budget across IPs and fails closed if storage is unavailable", async () => {
  mocks.session.mockResolvedValue({ user: account });
  mocks.upsert.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 4 });
  expect((await post(valid, { "x-forwarded-for": "192.0.2.9" })).status).toBe(429);
  const accountHash = mocks.upsert.mock.calls[1][0].create.keyHash;
  expect((await post("malformed")).status).toBe(400);
  mocks.upsert.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 4 });
  expect((await post()).status).toBe(429);
  expect(mocks.upsert.mock.calls[4][0].create.keyHash).toBe(accountHash);
  mocks.upsert.mockRejectedValueOnce(new Error("storage unavailable"));
  expect((await post()).status).toBe(500);
  expect(mocks.transaction).not.toHaveBeenCalled();
  expect(mocks.queue).not.toHaveBeenCalled();
});

it("bounds both declared and actual bytes, including incomplete requests", async () => {
  expect((await post(valid, { "content-type": "multipart/form-data" })).status).toBe(415);
  expect((await post(valid, { "content-length": "8193" })).status).toBe(413);
  expect((await post("界".repeat(3000), { "content-length": "1" })).status).toBe(413);
  vi.useFakeTimers();
  try {
    const body = new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode(JSON.stringify(valid)));
    } });
    const result = submit(new Request(origin, {
      method: "POST", headers: { origin, "content-type": "application/json" }, body, duplex: "half",
    } as RequestInit));
    await vi.advanceTimersByTimeAsync(5001);
    expect((await result).status).toBe(408);
  } finally {
    vi.useRealTimers();
  }
  expect(mocks.transaction).not.toHaveBeenCalled();
});

it("rejects spam, invalid text, extra fields and impersonation", async () => {
  for (const extra of [
    { category: "APP" }, { message: "too short" }, { message: "x".repeat(1501) }, { message: "a".repeat(12) },
    { message: "see https://example.test" }, { message: message + "\u0000" }, { message: message + "\ud800" },
    { website: "spam" }, { email: account.email }, { userId: "spoof" }, { mayContact: "true" }, { file: "data" },
  ]) {
    expect((await post({ ...valid, ...extra })).status).toBe(400);
  }
  expect((await post("{")).status).toBe(400);
  expect(mocks.transaction).not.toHaveBeenCalled();
});

it("does not schedule on outbox failure or disclose errors, and avoids retries after commit", async () => {
  mocks.queue.mockRejectedValueOnce(new Error(message));
  const response = await post();
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain(message);
  expect(mocks.schedule).not.toHaveBeenCalled();
  mocks.schedule.mockImplementationOnce(() => { throw new Error(message); });
  expect((await post()).status).toBe(201);
  expect(JSON.stringify(mocks.log.mock.calls)).not.toContain(message);
});
