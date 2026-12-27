import type { Page } from "@playwright/test";

// For long review captures, put fixed navigation at the end of the document.
// Always restore the phone viewport before the next assertion or interaction.
export async function captureWorkspace(page: Page, path: string) {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Workspace captures require a fixed viewport.");
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  try {
    await page.setViewportSize({ width: viewport.width, height });
    await page.screenshot({ path, fullPage: true, animations: "disabled" });
  } finally {
    await page.setViewportSize(viewport);
  }
}
