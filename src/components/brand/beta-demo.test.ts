import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DemoPanel } from "./beta-demo";
import { builds, initialDemo, updateDemo, type DemoState } from "./demo-data";

function render(state: DemoState) {
  return renderToStaticMarkup(createElement(DemoPanel, { state, dispatch: vi.fn() }));
}

describe("Aster Trails interactive example", () => {
  it.each([false, true])("shows a self-contained invitation (SGT: %s)", sgt => {
    const invite = updateDemo(initialDemo, { kind: "audience", sgt });
    const markup = render(updateDemo(invite, { kind: "preview" }));
    expect(markup).toContain(sgt ? "verified SGT ownership" : "Guest access available");
    expect(markup).toContain("Aster Trails");
    expect(markup).toContain("App screenshots");
    expect(markup.match(/<svg role="img"/g)).toHaveLength(3);
    expect(markup).toContain("Send sample feedback");
    expect(markup).not.toMatch(/<a |<form[^>]*action=|\/api\/|\/invite\//);
  });

  it("keeps the edited description with the original build and clears it on reset", () => {
    const testing = updateDemo(initialDemo, { kind: "preview" });
    const empty = updateDemo(testing, { kind: "edit", description: "  " });
    expect(updateDemo(empty, { kind: "send" })).toBe(empty);
    const edited = updateDemo(testing, { kind: "edit", description: "Map stops at <ridge>" });
    const review = updateDemo(edited, { kind: "send" });
    expect(render(review)).toContain("Map stops at &lt;ridge&gt;");
    expect(render(review)).toContain("Reported on v1.4.0");
    expect(updateDemo(review, { kind: "reset" })).toEqual(initialDemo);
  });

  it.each(["Bug", "Idea"] as const)("limits %s retests to the requested update and accepts only one answer", type => {
    const testing = updateDemo(initialDemo, { kind: "preview" });
    const sample = updateDemo(testing, { kind: "example", type });
    const review = updateDemo(sample, { kind: "send" });
    const retest = updateDemo(review, { kind: "request" });
    const markup = render(retest);
    expect(markup).toContain(type + " · Ready to retest");
    expect(markup).toContain("What happened when you tried v1.4.1?");
    expect(markup).toContain(">Fixed</button>");
    expect(markup).toContain(">Still happening</button>");
    expect(updateDemo(retest, { kind: "answer", version: builds.original, fixed: true })).toBe(retest);
    for (const fixed of [true, false]) {
      const result = updateDemo(retest, { kind: "answer", version: builds.target, fixed });
      expect(render(result)).toContain(type + (fixed ? " · Fixed" : " · In progress"));
      expect(updateDemo(result, { kind: "answer", version: builds.target, fixed: !fixed })).toBe(result);
    }
  });
});
