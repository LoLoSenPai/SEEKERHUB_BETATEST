import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/traffic/route";
import { AppError } from "@/src/lib/errors";
import { publicView, trafficSource } from "./dimensions";

const mocks = vi.hoisted(() => ({ rate: vi.fn(), write: vi.fn() }));
vi.mock("@/src/lib/db", () => ({ prisma: { $executeRaw: mocks.write } }));
vi.mock("@/src/lib/rate-limit", () => ({ consumeRateLimit: mocks.rate }));
vi.mock("@/src/lib/env", () => ({ getServerEnv: () => ({ BETTER_AUTH_URL: "https://hub.test" }) }));

function post(payload: unknown, headers: Record<string, string> = {}) {
  return POST(new Request("https://hub.test/api/traffic", {
    method: "POST",
    headers: { origin: "https://hub.test", "content-type": "application/json", ...headers },
    body: JSON.stringify(payload),
  }));
}

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("anonymous acquisition", () => {
  it("uses only exact public paths and known on-page tags", () => {
    for (const path of ["/invite/private", "/beta/123", "/explore/private", "/tester", "/admin", "/builder", "/constructor"]) {
      expect(publicView(path)).toBeNull();
    }
    expect(["/", "/explore", "/sign-in", "/sign-up"].map(publicView)).toEqual(["home", "explore", "sign-in", "sign-up"]);
    expect(trafficSource("?returnTo=/invite/token")).toBe("direct");
    expect(trafficSource("?utm_source=DISCORD&token=a")).toBe("discord");
    expect(trafficSource("?utm_source=solana-mobile")).toBe("solana-mobile");
    expect(trafficSource("?utm_source=x&utm_source=telegram")).toBe("other");
    expect(trafficSource("?utm_source=private@example.org")).toBe("other");
  });

  it("ignores privacy opt-outs before any database operation", async () => {
    expect((await post([["home", "direct"]], { dnt: "1" })).status).toBe(204);
    expect((await post([["home", "direct"]], { "sec-gpc": "1" })).status).toBe(204);
    expect(mocks.rate).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("rejects foreign origins, open dimensions, extra data and oversized batches", async () => {
    const valid = [["home", "x"]];
    expect((await post(valid, { origin: "https://elsewhere.test" })).status).toBe(403);
    expect((await post(valid, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post(valid, { "content-type": "text/plain" })).status).toBe(400);
    for (const invalid of [[], [["home", "x", 10]], [["beta", "x"]], [["home", "address"]],
      [["home", "x"], ["click-explore", "x", "/invite/private"]], Array(9).fill(["home", "x"]), "a".repeat(513)]) {
      expect((await post(invalid)).status).toBe(400);
    }
    expect(mocks.rate).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("only accepts a redacted origin with same-origin fetch metadata", async () => {
    const valid = [["click-listing", "x"]];
    expect((await post(valid, { origin: "null" })).status).toBe(403);
    expect((await post(valid, { origin: "null", "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post(valid, { origin: "null", "sec-fetch-site": "same-origin" })).status).toBe(204);
    expect(mocks.write).toHaveBeenCalledTimes(1);
  });

  it("cancels incomplete requests even when their first chunk parses", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode('[["home","x"]]')); },
      cancel,
    });
    const result = POST(new Request("https://hub.test/api/traffic", {
      method: "POST", headers: { origin: "https://hub.test", "content-type": "application/json" },
      body, duplex: "half",
    } as RequestInit));
    await vi.advanceTimersByTimeAsync(5001);
    expect((await result).status).toBe(400);
    expect(cancel).toHaveBeenCalledOnce();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("uses one shared rate limit and one UTC upsert for repeated events", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-01T00:01:00+02:00"));
    expect((await post([["home", "x"], ["home", "x"], ["click-demo", "dapport"]])).status).toBe(204);
    expect(mocks.rate).toHaveBeenCalledTimes(1);
    expect(mocks.rate).toHaveBeenCalledWith(expect.objectContaining({ action: "traffic.batch", windowMs: 60_000 }));
    expect(mocks.write).toHaveBeenCalledTimes(1);
    const [, day, rows] = mocks.write.mock.calls[0];
    expect(day).toBe("2026-02-28");
    expect(rows.values).toEqual(["home", "x", "home", "x", "click-demo", "dapport"]);
    mocks.rate.mockRejectedValueOnce(new AppError("Limited", 429));
    expect((await post([["explore", "telegram"]])).status).toBe(429);
    expect(mocks.write).toHaveBeenCalledTimes(1);
  });
});
