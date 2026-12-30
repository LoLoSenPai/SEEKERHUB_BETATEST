import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequest, postLive, threadRequest } from "./live-actions";
import type { LivePage, LiveThread, StorePresentation } from "./live-types";
import { LiveView } from "./live-view";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(() => vi.unstubAllGlobals());

const thread: LiveThread = {
  id: "thread", title: "Private report", type: "BUG", description: "**plain** <script>hello</script>",
  versionName: "1.1", versionCode: 11, installedVersion: "1.0", hasScreenshot: true,
  createdAt: "2026-03-19T13:22:00Z", updatedAt: "2026-03-20T13:22:00Z",
  messages: [{ id: "m", author: "BUILDER", body: "Private reply", createdAt: "2026-03-20T13:22:00Z" }],
  status: "READY_TO_RETEST", retestVersionName: "1.2", unread: true, needsReply: true,
};

function render(role: LivePage["role"], status = thread.status, isPublic = true, retestVersionName = thread.retestVersionName,
  listing: StorePresentation & Pick<LivePage, "entry"> = {}) {
  return renderToStaticMarkup(createElement(LiveView, { data: {
    ...listing,
    id: "app", name: "Example", packageName: "com.example", versionName: "1.3", versionCode: 13,
    signInUrl: "/sign-in", backUrl: "/dashboard", role, isPublic, canSubmitFeedback: role === "tester" && isPublic, nextCursor: "a+b/=",
    threads: [{ ...thread, status, retestVersionName }],
  } }));
}

describe("Live feedback controls", () => {
  it("renders only the app and sign-in for visitors, even with unexpected thread data", () => {
    const html = render("visitor");
    expect(html).toContain("Version 1.3 (13)");
    expect(html).toContain('href="/sign-in"');
    expect(html).not.toMatch(/Private report|Private reply|thread|screenshot|<form|Older threads/i);
  });

  it("keeps Store screenshots separate from private reports for visitors", () => {
    const html = render("visitor", thread.status, true, null, {
      listingIcon: "https://store.test/icon", listingBanner: "https://store.test/banner",
      listingDescription: "<b>Example</b>", listingScreenshots: ["https://store.test/one", "https://store.test/two"],
    });
    expect(html).toContain("&lt;b&gt;Example&lt;/b&gt;");
    expect(html).toContain("Store screenshots");
    for (const asset of ["icon", "banner", "one", "two"]) expect(html).toContain(`src="https://store.test/${asset}"`);
    expect(html.match(/referrerpolicy="no-referrer"/gi)).toHaveLength(4);
    expect(html.match(/loading="lazy"/g)).toHaveLength(4);
    expect(html).not.toMatch(/_next\/image|\/api\/live|Private report|Private reply/);
  });

  it.each(["tester", "publisher"] as const)("keeps the %s header compact with direct access to Store screenshots", role => {
    const html = render(role, thread.status, true, "1.2", {
      listingIcon: "https://store.test/icon", listingBanner: "https://store.test/banner",
      listingDescription: "Listing description", listingScreenshots: ["https://store.test/one"],
    });
    const header = html.slice(0, html.indexOf("</header>"));
    expect(header).toContain('src="https://store.test/icon"');
    expect(header).toContain("Version 1.3 (13)");
    expect(header).not.toContain("https://store.test/banner");
    expect(header).toMatch(/<details><summary>App details<\/summary>.*com\.example.*Listing description.*<\/details><details[^>]*><summary[^>]*>Store screenshots<\/summary>/);
    expect(header).toContain('src="https://store.test/one"');
    expect(header).not.toContain("AI assistant");
    expect(html).toContain(role === "tester" ? "AI assistant" : "Each tester sees only their own conversation.");
    expect(html).not.toContain("Sign in to give feedback");
  });

  it("opens the labeled game form even with existing threads and preserves the supplied hints", () => {
    const html = render("tester", "FIXED", true, null, { entry: { type: "IDEA", version: "1.2+test 5" } });
    expect(html).toMatch(/<details[^>]* open="">.*New feedback.*<form[^>]*aria-label="New feedback"/);
    for (const label of ["Title", "Type", "Description", "Installed version (optional)"]) {
      expect(html).toContain(">" + label + "</label>");
    }
    expect(html).toContain('value="1.2+test 5"');
    expect(html).toContain('value="IDEA" selected=""');
    expect(html.indexOf("Send feedback")).toBeLessThan(html.indexOf("Private report"));
  });

  it("puts the requested version and tester decision before the reply history", () => {
    const tester = render("tester");
    expect(tester).toMatch(/Have you tested <strong>1\.2<\/strong>\?.*Confirm fix.*Still broken.*Private reply.*Send reply/);
    expect(render("publisher")).toMatch(/Retest requested for <strong>1\.2<\/strong>.*Private reply/);
  });

  it("separates all three versions and shows plain text and private links", () => {
    const html = render("tester");
    expect(html).toContain("AI assistant");
    expect(html).toContain("Store at submission: 1.1 (11)");
    expect(html).toContain("Installed: <bdi>1.0</bdi>");
    expect(html).toContain("Have you tested <strong>1.2</strong>?");
    expect(html).toContain("**plain** &lt;script&gt;hello&lt;/script&gt;");
    expect(html).toContain('href="/api/live/app/screenshots/thread"');
    expect(html).toContain('href="/live/app?before=a%2Bb%2F%3D"');
    expect(html).toContain("Send feedback");
    expect(html).toContain("Confirm fix");
    expect(html).toContain("Still broken");
    expect(html).not.toMatch(/Request retest|Close thread|Reopen thread/);
  });

  it("only stops creation when private", () => {
    const html = render("tester", "READY_TO_RETEST", false);
    expect(html).not.toContain("Send feedback");
    expect(html).toContain("Send reply");
    expect(html).toContain("Confirm fix");
    expect(render("publisher", "IN_PROGRESS", false)).toContain("Request retest");
  });

  it("never substitutes the latest Store version for a missing retest target", () => {
    const html = render("tester", "READY_TO_RETEST", true, null);
    expect(html).toContain("Retest version unavailable");
    expect(html).not.toMatch(/Confirm fix|Still broken/);
    expect(html).toContain("Send reply");
  });

  it("keeps open-thread actions separate by role and status", () => {
    const html = render("publisher", "NEW");
    expect(html).toContain("Request retest");
    expect(html).toContain("Close thread");
    expect(html).toContain("Send reply");
    expect(html).not.toMatch(/Send feedback|Confirm fix|Still broken|Reopen thread/);
    expect(render("publisher")).not.toMatch(/Confirm fix|Still broken/);
    expect(render("tester", "IN_PROGRESS")).not.toMatch(/Confirm fix|Still broken|Request retest/);
    expect(render("publisher", "CLOSED")).toContain("Reopen thread");
    expect(render("tester", "CLOSED")).not.toContain("Reopen thread");
    expect(render("publisher", "FIXED")).not.toMatch(/Request retest|Close thread|Reopen thread/);
  });
});

function feedback() {
  const form = new FormData();
  form.set("title", " Bug ");
  form.set("type", "BUG");
  form.set("description", "Crash");
  return form;
}

describe("Live requests", () => {
  it("posts trimmed JSON with the current Store version, without guessing the installed version", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    await postLive("a/b", createRequest(feedback(), 13));
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe("/api/live/a%2Fb");
    expect(options).toMatchObject({ method: "POST", mode: "same-origin", redirect: "error" });
    expect(JSON.parse(options.body)).toEqual({
      action: "create", versionCode: 13, title: "Bug", description: "Crash", type: "BUG",
    });
  });

  it.each([["title", "  aa "], ["title", "a".repeat(121)], ["description", "oops "],
    ["description", "a".repeat(4001)], ["installedVersion", "a".repeat(81)], ["type", "other"]])(
    "rejects invalid %s", (key, value) => {
      const form = feedback();
      form.set(key, value);
      expect(() => createRequest(form, 13)).toThrow();
    });

  it("posts a separate screenshot and JSON payload at the limits", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    const form = feedback();
    form.set("title", "a".repeat(120));
    form.set("description", "a".repeat(4000));
    form.set("installedVersion", "v".repeat(80));
    const file = new File([new Uint8Array(3 * 1024 * 1024)], "a.webp", { type: "image/webp" });
    form.set("screenshot", file);
    await postLive("app", createRequest(form, 13));
    const { headers, body } = fetch.mock.calls[0][1];
    expect(headers).toBeUndefined();
    expect(body.get("screenshot")).toBe(file);
    expect(JSON.parse(body.get("payload"))).toEqual({
      action: "create", versionCode: 13, title: "a".repeat(120), description: "a".repeat(4000),
      type: "BUG", installedVersion: "v".repeat(80),
    });
  });

  it("rejects unsupported, empty and oversized screenshots", () => {
    const form = feedback();
    for (const [type, size] of [["image/gif", 3], ["image/png", 0], ["image/jpeg", 3145729]] as const) {
      form.set("screenshot", new File([new Uint8Array(size)], "a.png", { type }));
      expect(() => createRequest(form, 13)).toThrow(/screenshot/);
    }
  });

  it("pins every mutation to the thread revision and only retest to the current Store version", () => {
    const base = { threadId: thread.id, updatedAt: thread.updatedAt };
    for (const action of ["confirm", "still_broken", "close", "reopen"] as const) {
      expect(threadRequest(thread, 13, action).payload).toEqual({ action, ...base });
    }
    expect(threadRequest(thread, 13, "retest").payload).toEqual({ action: "retest", ...base, versionCode: 13 });
    const body = "a".repeat(2000);
    expect(threadRequest(thread, 13, "reply", body).payload).toEqual({ action: "reply", ...base, body });
    expect(() => threadRequest(thread, 13, "reply", "  ")).toThrow();
    expect(() => threadRequest(thread, 13, "reply", body + "a")).toThrow();
  });

  it("does not automatically retry conflicts or treat missing acknowledgements as success", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: "stale" }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ error: "Invalid screenshot" }))
      .mockResolvedValueOnce(new Response("not JSON"));
    vi.stubGlobal("fetch", fetch);
    const send = () => postLive("app", createRequest(feedback(), 13));
    await expect(send()).rejects.toThrow(/signed in/);
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(send()).rejects.toThrow("Invalid screenshot");
    await expect(send()).rejects.toThrow(/No confirmation/);
  });
});
