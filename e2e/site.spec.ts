import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

test("static site renders offline with no remote requests", async ({ page }) => {
  const onlineBase = process.env.PURQIEK_BASE_URL?.trim();
  const allowedOrigin = onlineBase ? new URL(onlineBase).origin : null;
  const external: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (/^(file|data|blob):/.test(url)) return;
    if (allowedOrigin && new URL(url).origin === allowedOrigin) return;
    external.push(url);
  });

  const indexUrl = onlineBase ?? pathToFileURL(resolve(import.meta.dirname, "../site/index.html")).href;
  await page.goto(indexUrl);
  await expect(page).toHaveTitle(/Purqiek/);
  await expect(page.locator("html")).toHaveAttribute("data-version", "1.0.0");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Calendar discovery");
  await expect(page.getByText("No analytics, no remote fonts, no third-party scripts on this site.")).toBeVisible();

  await page.getByRole("link", { name: "Privacy", exact: true }).first().click();
  await expect(page).toHaveURL(/privacy\.html$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Privacy");
  await expect(page.getByRole("heading", { name: "Network access" })).toBeVisible();

  await page.getByRole("link", { name: "Back to home" }).click();
  await expect(page).toHaveURL(/index\.html$/);

  expect(external).toEqual([]);
});
