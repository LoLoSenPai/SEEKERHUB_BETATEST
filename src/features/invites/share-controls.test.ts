import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { toCanvas } from "qrcode";
import { ShareControls } from "./share-controls";
import { copyLink, renderQr, shareLink } from "./share-controls-browser";
import { ReleaseSharing } from "./release-sharing";

vi.mock("qrcode", () => ({ toCanvas: vi.fn() }));
const url = "https://example.test/invite/private-token";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("keeps the private URL out of the initial markup and hides unavailable actions", () => {
  const props = { href: "/builder/apps/demo/invites", title: "Share" };
  const html = renderToStaticMarkup(createElement(ReleaseSharing, { ...props, sharing: {
    kind: "invite", url, label: "QA", scope: "This version only", remaining: 1, expiresAt: null, appWide: false,
  } }));
  expect(html).toContain("Private invite");
  expect(html).toContain("Copy invite link");
  expect(html).toContain("QR code");
  expect(html).not.toMatch(/private-token|<canvas|download=/);
  expect(renderToStaticMarkup(createElement(ReleaseSharing, { ...props, sharing: { kind: "unavailable" } }))).toBe("");
});

it.each([
  [{ beta: "public" }, "Public beta"],
  [{ beta: "unlisted" }, "Unlisted beta"],
  [{ direct: true }, "Direct release"],
] as const)("explains access for %o", (options, label) => {
  const html = renderToStaticMarkup(createElement(ShareControls, { url, ...options }));
  expect(html).toContain(label);
  expect(html).not.toContain("Private invite");
});

it("offers manual copy when clipboard is missing or denied", async () => {
  vi.stubGlobal("navigator", {});
  expect(await copyLink(url)).toBe("manual");
  const writeText = vi.fn().mockRejectedValueOnce(new Error("denied"));
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  expect(await copyLink(url)).toBe("manual");
  expect(await copyLink(url)).toBe("copied");
  expect(writeText).toHaveBeenCalledWith(url);
});

it("does not report native cancellation as failure or silently copy", async () => {
  const share = vi.fn().mockRejectedValueOnce(new DOMException("cancel", "AbortError"))
    .mockRejectedValueOnce(new Error("denied"));
  const writeText = vi.fn();
  vi.stubGlobal("navigator", { share, clipboard: { writeText } });
  expect(await shareLink(url)).toBe("idle");
  expect(await shareLink(url)).toBe("failed");
  expect(await shareLink(url)).toBe("idle");
  expect(share).toHaveBeenCalledWith(expect.objectContaining({ url }));
  expect(writeText).not.toHaveBeenCalled();
});

it("exports only the local QR and discards cancelled or invalid images", async () => {
  const controller = new AbortController();
  const png = "data:image/png;base64,AAAA";
  const toDataURL = vi.fn().mockReturnValueOnce(png).mockReturnValue("data:,");
  const canvas = { toDataURL } as unknown as HTMLCanvasElement;
  expect(await renderQr(canvas, url, controller.signal)).toBe(png);
  expect(toCanvas).toHaveBeenCalledWith(canvas, url, { width: 1024, margin: 4 });
  await expect(renderQr(canvas, url, controller.signal)).rejects.toThrow("PNG export failed");
  vi.mocked(toCanvas).mockImplementationOnce(async () => controller.abort());
  expect(await renderQr(canvas, url, controller.signal)).toBeUndefined();
  expect(toDataURL).toHaveBeenCalledTimes(2);
});
