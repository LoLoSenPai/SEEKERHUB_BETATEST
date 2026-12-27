import { afterEach, expect, it, vi } from "vitest";
import { Traffic } from "./traffic";

const hooks = vi.hoisted(() => ({ effect: vi.fn() }));
vi.mock("react", () => ({
  useRef: () => ({ current: null }),
  useEffect: (effect: () => void) => hooks.effect.mockImplementation(effect),
}));
vi.mock("next/navigation", () => ({ usePathname: () => window.location.pathname }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function mount(pathname: string, privacy = {}) {
  vi.useFakeTimers();
  const send = vi.fn().mockResolvedValue(null);
  const addEventListener = vi.fn();
  class Target {
    constructor(private value: string) {}
    closest() { return { getAttribute: () => this.value }; }
  }
  vi.stubGlobal("Element", Target);
  vi.stubGlobal("navigator", privacy);
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener, removeEventListener: vi.fn() });
  vi.stubGlobal("window", {
    location: { pathname, search: "?utm_source=telegram&returnTo=/invite/secret" },
    setTimeout, clearTimeout, addEventListener, removeEventListener: vi.fn(),
  });
  Traffic();
  const cleanup = hooks.effect();
  const click = addEventListener.mock.calls.find(([name]) => name === "click")?.[1];
  return { send, cleanup, click: (value: string) => click?.({ isTrusted: true, target: new Target(value) }) };
}

it("batches views and marked clicks, strips private context and sends no credentials", () => {
  const { click, send, cleanup } = mount("/");
  click("demo");
  click("/invite/secret");
  click("publish");
  expect(send).not.toHaveBeenCalled();
  vi.advanceTimersByTime(5000);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith("/api/traffic", expect.objectContaining({
    mode: "same-origin", credentials: "omit", referrer: "", referrerPolicy: "no-referrer", redirect: "error", keepalive: true,
    body: JSON.stringify([["home", "telegram"], ["click-demo", "telegram"], ["click-publish", "telegram"]]),
  }));
  cleanup();
});

it.each([
  ["/invite/secret", {}], ["/beta/unlisted", {}], ["/", { doNotTrack: "1" }], ["/explore", { globalPrivacyControl: true }],
] as const)("sends nothing for %s with privacy settings %j", (path, privacy) => {
  const { click, send, cleanup } = mount(path, privacy);
  click("explore");
  vi.runAllTimers();
  expect(send).not.toHaveBeenCalled();
  cleanup?.();
});
