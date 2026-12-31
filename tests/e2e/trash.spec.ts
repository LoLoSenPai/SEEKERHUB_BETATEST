import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { createBuilder, localBrowser, localEnvironment } from "../fixtures/ai-mcp";

test("Trash: restore, cancel, then queue only confirmed items", async ({ baseURL, page }, info) => {
  const { databaseUrl, origin } = localEnvironment(baseURL);
  await localBrowser(page.context(), origin);
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  try {
    const builder = await createBuilder(db, "Keep me");
    const deletedAt = new Date();
    const purgeAfter = new Date(deletedAt.getTime() + 86_400_000);
    await db.appProject.update({ where: { id: builder.projectId }, data: { deletedAt, purgeAfter } });
    await db.appProject.createMany({ data: ["Moon Garden", "Coral Reef"].map(name => ({
      name, slug: randomUUID(), ownerId: builder.id, publisherName: "Aster Labs", deletedAt, purgeAfter,
    })) });
    await builder.signIn(page, "/builder/trash");
    const contents = page.getByRole("region", { name: "Trash contents" });
    await expect(contents.getByRole("listitem")).toHaveCount(3);
    await page.screenshot({ path: info.outputPath("trash-desktop.png") });
    await contents.getByRole("button", { name: /^Restore Keep me/ }).click();
    await expect(contents.getByRole("listitem")).toHaveCount(2);
    await page.setViewportSize({ width: 360, height: 800 });
    await contents.getByRole("button", { name: /^Delete permanently: Moon/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).not.toContainText("Coral Reef");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await contents.getByRole("button", { name: "Empty trash" }).click();
    await expect(dialog).toContainText("Coral Reef");
    await expect(dialog).not.toContainText("Keep me");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath("trash-confirm-mobile.png") });
    const confirm = dialog.getByRole("button", { name: "Delete permanently", exact: true });
    await confirm.click();
    await expect(dialog.getByRole("textbox")).not.toHaveJSProperty("validationMessage", "");
    await dialog.getByRole("textbox").fill("DELETE");
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(contents.getByText("Awaiting cleanup")).toHaveCount(2);
    await expect(contents.getByRole("button", { name: /Restore|Empty trash/ })).toHaveCount(0);
    expect(await db.appProject.count({ where: { ownerId: builder.id, purgeAfter: { lte: new Date() } } })).toBe(2);
    expect(await db.appProject.findUnique({ where: { id: builder.projectId } }))
      .toMatchObject({ deletedAt: null, purgeAfter: null });
  } finally {
    await db.$disconnect();
  }
});
