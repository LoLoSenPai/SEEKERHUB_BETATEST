import { test, expect } from "@playwright/test";

test("homepage explains the product without a role-selection gate", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName("Test it before you ship it.");
  await expect(page.getByRole("link", { name: "Start a beta", exact: true })).toHaveAttribute("href", "/sign-in?returnTo=%2Fbuilder");
  await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute("href", "/sign-in");
  await expect(page.getByRole("link", { name: /I'm a tester|Publish an app/ })).toHaveCount(0);
  await page.getByRole("link", { name: "How it works", exact: true }).first().click();
  await expect(page).toHaveURL(/#how-it-works$/);
  for (const name of ["Upload", "Share", "Improve"]) await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
});

test("only explicit theme choices persist across page loads", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const toggle = page.getByRole("button", { name: "Switch to light theme" });
  await expect(toggle).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("seekerhub-theme"))).toBeNull();
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.getByRole("button", { name: "Switch to dark theme" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("legacy intents open the same account entry instead of role tabs", async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));
  for (const intent of ["builder", "tester"]) {
    await page.goto(`/sign-in?intent=${intent}`);
    await expect(page.getByRole("button", { name: "Send magic link" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Connect wallet|Use installed wallet)$/ })).toHaveCount(1);
    await expect(page.getByRole("link", { name: /^(Builder|Tester)$/ })).toHaveCount(0);
  }
  expect(pageErrors).toEqual([]);
});

test("mobile landing keeps the primary actions visible", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  await expect(page.getByRole("link", { name: "Start a beta", exact: true })).toBeInViewport();
  await expect(page.getByRole("banner").getByRole("link", { name: "Explore" })).toBeInViewport();
  await expect(page.getByRole("button", { name: /theme/i })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    const artwork = await page.locator(".home-hero-art").boundingBox();
    expect(artwork).not.toBeNull();
    expect(artwork!.x).toBeGreaterThanOrEqual(0);
    expect(artwork!.x + artwork!.width).toBeLessThanOrEqual(width);
  }
});

test("the landing page keeps readable type and actions on large desktops", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const heading = page.getByRole("heading", { level: 1 });
  const start = page.getByRole("link", { name: "Start a beta", exact: true });
  await expect(heading).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [[1440, 900], [1920, 960], [2560, 1280]]) {
    await page.setViewportSize({ width, height });
    await expect(start).toBeInViewport();
    expect(await heading.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeLessThanOrEqual(120);
    expect(await start.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeLessThanOrEqual(22);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (width === 2560) await page.getByRole("button", { name: "Switch to dark theme" }).click();
    await page.locator(".home-hero-art").evaluate(async el => {
      const artwork = new Image();
      artwork.src = getComputedStyle(el).backgroundImage.slice(5, -2);
      await artwork.decode();
    });
    await page.screenshot({ path: testInfo.outputPath(`desktop-${width}.png`) });
  }
});

test("the interactive walkthrough never sends a real invite or feedback", async ({ page }, testInfo) => {
  await page.goto("/");
  const mutations: string[] = [];
  page.on("request", request => { if (request.method() !== "GET") mutations.push(request.url()); });
  const trigger = page.getByRole("button", { name: "Try the demo" });
  await trigger.click();
  const tour = page.getByRole("dialog");
  await tour.getByRole("button", { name: "Seeker Genesis Token" }).click();
  await tour.getByRole("button", { name: "Preview invite" }).click();
  await expect(tour.getByText(/verified SGT ownership/)).toBeVisible();
  await tour.screenshot({ path: testInfo.outputPath("demo-invitation.png") });
  const screenshot = tour.getByRole("button", { name: "View screenshot 2 full screen" });
  await screenshot.click();
  const viewer = page.getByRole("dialog", { name: "Screenshot viewer" });
  await expect(viewer.getByRole("img", { name: /switchbacks/ })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(viewer.getByRole("img", { name: /elevation profile/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(screenshot).toBeFocused();
  await tour.getByRole("button", { name: /offline map/i }).click();
  await tour.getByRole("button", { name: "Send sample feedback" }).click();
  await tour.getByRole("button", { name: /request a retest/ }).click();
  await expect(tour.getByText("Idea · Ready to retest")).toBeVisible();
  await tour.getByRole("button", { name: "Still happening" }).click();
  await expect(tour.getByRole("status")).toContainText("back in progress");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  expect(mutations).toEqual([]);
});
