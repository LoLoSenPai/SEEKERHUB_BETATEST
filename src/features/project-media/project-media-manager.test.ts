import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectMediaManager } from "./project-media-manager";
import { mediaSelectionError } from "./use-project-media";

const mocks = vi.hoisted(() => ({ client: false }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("react", async (importOriginal) => {
  const original = await importOriginal<typeof import("react")>();
  return { ...original, useSyncExternalStore: (
    subscribe: (callback: () => void) => () => void, getSnapshot: () => boolean, getServerSnapshot: () => boolean,
  ) => mocks.client ? getSnapshot() : original.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot) };
});

beforeEach(() => { mocks.client = false; });

describe("project image selections", () => {
  const png = new File(["image"], "shot.png", { type: "image/png" });
  const screenshots = Array.from({ length: 5 }, (_, position) => ({
    id: String(position), kind: "SCREENSHOT" as const, position, width: 1080, height: 1920, url: `/shot-${position}.webp`,
  }));

  it("only allows batches when adding screenshots, within the remaining slots", () => {
    const files = [png, png];
    const batch = { files, kind: "SCREENSHOT" as const };
    expect(mediaSelectionError(batch, screenshots.slice(0, 3))).toBe("");
    expect(mediaSelectionError(batch, screenshots.slice(0, 4))).toContain("slots left: 1");
    expect(mediaSelectionError({ ...batch, replaceId: "0" }, screenshots)).toContain("one image");
    expect(mediaSelectionError({ ...batch, files: [png], replaceId: "0" }, screenshots)).toBe("");
    for (const kind of ["ICON", "BANNER"] as const) {
      expect(mediaSelectionError({ files, kind }, [])).toContain("one image");
    }
  });

  it("validates the whole batch before saving any screenshot", () => {
    for (const invalid of [
      new File([], "empty.png", { type: "image/png" }),
      new File(["text"], "not.png", { type: "text/plain" }),
      new File([new Uint8Array(3 * 1024 * 1024 + 1)], "large.webp", { type: "image/webp" }),
    ]) {
      expect(mediaSelectionError({ files: [png, invalid], kind: "SCREENSHOT" }, [])).toContain("3 MiB");
    }
  });

  it("offers multiple selection only on the add button with at least two free slots", () => {
    mocks.client = true;
    for (const count of [3, 4, 5]) {
      const markup = renderToStaticMarkup(createElement(ProjectMediaManager, {
        projectId: "project", initialMedia: screenshots.slice(0, count),
      }));
      const multiple = markup.match(/<input\b[^>]*\bmultiple=""[^>]*>/g) ?? [];
      expect(multiple).toHaveLength(count === 3 ? 1 : 0);
      if (count === 3) expect(multiple[0]).toContain('aria-label="Add screenshot"');
      expect(markup.includes('aria-label="Add screenshot"')).toBe(count < 5);
    }
  });
});

function render(withMedia = false) {
  return renderToStaticMarkup(createElement(ProjectMediaManager, {
    projectId: "project",
    initialMedia: withMedia ? [{ id: "icon", kind: "ICON", url: "https://storage.example/icon.webp", width: 512, height: 512, position: 0 }] : [],
  }));
}

describe("project media hydration boundary", () => {
  it.each([false, true])("disables every upload and replacement input during SSR (existing media: %s)", (withMedia) => {
    const markup = render(withMedia);
    const inputs = markup.match(/<input\b[^>]*type="file"[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(3);
    for (const input of inputs) expect(input).toContain('disabled=""');
    for (const button of markup.match(/<button\b[^>]*>/g) ?? []) expect(button).toContain('disabled=""');
    expect(markup).toMatch(/<fieldset\b[^>]*disabled=""/);
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain("Preparing image controls...");
  });

  it("enables idle inputs and refresh after the client hydration snapshot", () => {
    mocks.client = true;
    const markup = render(true);
    for (const input of markup.match(/<input\b[^>]*type="file"[^>]*>/g) ?? []) expect(input).not.toContain("disabled");
    expect(markup).not.toMatch(/<fieldset\b[^>]*disabled/);
    expect(markup).toContain('aria-busy="false"');
    expect(markup).not.toContain("Preparing image controls...");
  });

  it("replaces visible native inputs with named upload buttons and explains the Store dimensions", () => {
    mocks.client = true;
    const markup = render();
    for (const input of markup.match(/<input\b[^>]*type="file"[^>]*>/g) ?? []) expect(input).toContain('hidden=""');
    expect(markup).toContain('aria-label="Add app banner"');
    expect(markup).toContain("1200 x 600 px");
    expect(markup).not.toContain("1600 x 900");
    expect(markup).toContain("Images are optional and saved as you add them.");
    expect(markup).toMatch(/<details\b/);
    expect(markup).not.toMatch(/<details\b[^>]*open/);
  });

  it("uses the existing image as the replacement control with a named corner remove button", () => {
    mocks.client = true;
    const markup = render(true);
    expect(markup).toContain('aria-label="Replace app icon"');
    expect(markup).toContain('aria-label="Remove app icon"');
    expect(markup).not.toContain('>Replace app icon<');
    expect(markup).toContain("Click an image to replace it.");
    expect(markup).toContain("Public betas keep the original image until a listing update is approved.");
    expect(markup).toContain("originals kept for public betas");
  });
});
