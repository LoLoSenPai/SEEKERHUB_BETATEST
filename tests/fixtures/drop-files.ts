import { expect, type Locator } from "@playwright/test";

type TestFile = { name: string; mimeType: string; buffer: Buffer };

export async function dropFiles(target: Locator, files: TestFile[], active = true) {
  const transfer = await target.evaluateHandle((_, payload) => {
    const data = new DataTransfer();
    for (const { name, mimeType, base64 } of payload) {
      const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
      data.items.add(new File([bytes], name, { type: mimeType }));
    }
    return data;
  }, files.map(({ name, mimeType, buffer }) => ({ name, mimeType, base64: buffer.toString("base64") })));

  try {
    const canceled = (type: string) => target.evaluate((element, { type, dataTransfer }) =>
      !element.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true })),
    { type, dataTransfer: transfer });
    await canceled("dragenter");
    expect(await canceled("dragover")).toBe(true);
    if (active) {
      await expect(target.locator("xpath=ancestor-or-self::*[@data-file-drag][1]")).toHaveAttribute("data-file-drag", "true");
    }
    expect(await canceled("drop")).toBe(true);
    await expect(target.page().locator('[data-file-drag="true"]')).toHaveCount(0);
  } finally {
    await transfer.dispose();
  }
}
