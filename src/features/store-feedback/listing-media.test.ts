import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as gallery from "@/src/features/project-media/screenshot-rail";
import { ScreenshotViewer } from "@/src/features/project-media/screenshot-viewer";
import { ListingBanner, ListingDetails, ListingIcon } from "./listing-media";

vi.mock("react", async importOriginal => ({ ...await importOriginal<typeof React>() }));
vi.mock("@/src/features/project-media/private-media-image", () => ({
  PrivateMediaImage: () => { throw new Error("Store images must not request private media"); },
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const portrait = "https://r2.solanaappstore.com/quiet/portrait.webp";
const landscape = "https://solanamobiledappstore.com/merge/landscape.png";
const rejected = [
  "/api/project-media/private/url", "/api/live/app/screenshots/thread",
  "javascript:alert(1)", "data:image/png;base64,abc", "http://solanaappstore.com/shot",
  "https://r2.solanaappstore.com.other.test/shot", "https://solanaappstore.com@other.test/shot",
  "https://other.test/shot", portrait + "?token=private", portrait + "a".repeat(2048),
];

const { createElement } = React;

function render(props: React.ComponentProps<typeof ListingDetails>) {
  return renderToStaticMarkup(createElement(ListingDetails, props));
}

describe("Store listing media", () => {
  it("uses the beta rail and viewer with only the distinct, approved Store images", () => {
    const rail = vi.spyOn(gallery, "ScreenshotRail");
    const html = render({ screenshots: [portrait, ...rejected, portrait, landscape] });
    expect(html).toMatch(/<details[^>]*><summary[^>]*>Store screenshots<\/summary>/);
    expect(html).not.toMatch(/<details[^>]* open[=>\s]|<dialog|_next\/image|\/api\/|App screenshots/);
    expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(2);
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(html.match(/referrerpolicy="no-referrer"/gi)).toHaveLength(2);
    expect(html.match(/loading="lazy"/g)).toHaveLength(2);
    expect(html.match(/decoding="async"/g)).toHaveLength(2);
    for (const src of rejected) expect(html).not.toContain(src);

    const { items } = rail.mock.calls[0][0];
    expect(items.map(item => item.id)).toEqual([portrait, landscape]);
    const dialog = renderToStaticMarkup(createElement(ScreenshotViewer, { items, initialIndex: 1, onDismiss: vi.fn() }));
    expect(dialog).toContain('aria-label="Close screenshot viewer"');
    expect(dialog).toContain('aria-label="Next screenshot"');
    expect(dialog).toContain('alt="Store screenshot 2"');
    expect(dialog).toContain('src="' + landscape + '"');
    expect(dialog).toMatch(/referrerpolicy="no-referrer"/i);
    expect(dialog).not.toContain(portrait);
    expect(dialog).not.toMatch(/_next\/image|\/api\/|<link/);
  });

  it("omits missing media and offers no viewer when all screenshots are invalid", () => {
    expect(render({ description: null, screenshots: [] })).toBe("");
    const html = render({ screenshots: rejected });
    expect(html).toContain("Screenshots unavailable.");
    expect(html).not.toMatch(/<img|<button|<dialog/);
    expect(renderToStaticMarkup(createElement(ListingIcon, { name: "Quiet", src: "/private" }))).toContain(">Q</span>");
    expect(renderToStaticMarkup(createElement(ListingBanner, { src: "http://other.test/banner" }))).toBe("");
  });

  it("keeps the Store limit and single-image controls", () => {
    const rail = vi.spyOn(gallery, "ScreenshotRail");
    render({ screenshots: [portrait] });
    const { items } = rail.mock.calls[0][0];
    const dialog = renderToStaticMarkup(createElement(ScreenshotViewer, { items, initialIndex: 0, onDismiss: vi.fn() }));
    expect(dialog).not.toMatch(/Previous screenshot|Next screenshot/);
    const html = render({ screenshots: Array.from({ length: 10 }, (_, i) => portrait + i) });
    expect(html.match(/<img /g)).toHaveLength(8);
  });

  it("keeps the complete description as plain text with no speculative toggle before layout", () => {
    const description = "Quiet <script>\n" + "word ".repeat(100);
    const html = render({ description });
    expect(html).toContain('dir="auto"');
    expect(html).toContain("line-clamp-3");
    expect(html).toContain(description.replace("<script>", "&lt;script&gt;"));
    expect(html).not.toMatch(/<script|<button|<details/);
  });

  it.each([72, 96])("offers Read more only when the measured content overflows (%i px)", scrollHeight => {
    // Node has no layout engine. Run the initial measurement once during the server render.
    const element = { clientHeight: 72, scrollHeight };
    vi.spyOn(React, "useRef").mockReturnValue({ current: element });
    vi.spyOn(React, "useEffect").mockImplementation(() => {}).mockImplementationOnce(effect => { effect(); });
    vi.stubGlobal("ResizeObserver", class { observe = vi.fn(); });
    const html = render({ description: "Same text at different widths" });
    if (scrollHeight === 72) {
      expect(html).not.toContain("<button");
    } else {
      const id = html.match(/<p[^>]* id="([^"]+)"/)?.[1];
      expect(html).toContain('aria-controls="' + id + '"');
      expect(html).toContain('aria-expanded="false"');
      expect(html).toContain("Read more");
    }
  });
});
