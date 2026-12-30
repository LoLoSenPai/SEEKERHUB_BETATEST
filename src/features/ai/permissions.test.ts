import { describe, expect, it } from "vitest";
import { actions, allowed, modeScopes, permissions, readTools, storeActions, storeReads, uploadTools } from "./permissions";

describe("AI tool grants", () => {
  it("keeps all previous grants beta-only and requires the matching permissions for Store tools", () => {
    const tools = [...storeReads, ...Object.keys(storeActions)];
    for (const tool of tools) {
      expect(allowed(tool, modeScopes("FULL"), null)).toBe(false);
      expect(allowed(tool, ["store"], null)).toBe(false);
      expect(allowed(tool, ["store", ...modeScopes("READ_ONLY")], "app")).toBe(storeReads.includes(tool));
      expect(allowed(tool, ["store", ...modeScopes("FULL")], "app")).toBe(true);
    }
    expect(allowed("get_store_feedback_screenshot", ["feedback", "store"], null)).toBe(false);
    expect(allowed("confirm_store_fix", ["store", ...modeScopes("FULL")], null)).toBe(false);
  });

  it("only exposes inventory, statistics and approval status without optional permissions", () => {
    const tools = [...readTools, "get_action", ...uploadTools, ...Object.keys(actions)];
    expect(tools.filter(tool => allowed(tool, [], null))).toEqual([
      "list_apps", "list_builds", "get_analytics", "get_action",
    ]);
  });

  it.each([["get_feedback_screenshot", "screenshots"], ["request_retest", "replies"], ["reply_feedback", "replies"]])(
    "requires both feedback and the extra permission for %s", (tool, scope) => {
      expect(allowed(tool, [scope], "one")).toBe(false);
      expect(allowed(tool, ["feedback"], "one")).toBe(false);
      expect(allowed(tool, ["feedback", scope], "one")).toBe(true);
    },
  );

  it("rechecks the actual audience instead of treating upload or private access as open access", () => {
    for (const audience of [false, true]) {
      expect(allowed("publish_build", ["builds"], "one", audience)).toBe(false);
      expect(allowed("publish_build", ["private"], "one", audience)).toBe(!audience);
      expect(allowed("publish_build", ["open"], "one", audience)).toBe(audience);
    }
  });

  it("does not grant account-wide creation to a project token, or any MCP approval tool", () => {
    const all = Object.keys(permissions);
    expect(allowed("create_app", all, "one")).toBe(false);
    expect(allowed("create_app", ["profile"], null)).toBe(true);
    for (const name of ["approve", "decide", "delete_app", "issue_token", "toString"]) {
      expect(allowed(name, all, null)).toBe(false);
    }
  });
});
