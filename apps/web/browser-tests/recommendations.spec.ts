import { expect, test } from "@playwright/test";
import { createAccount, createCatalog, resetShop } from "./support";

// "You may also like" from the same category; "Recently viewed" kept in this browser only.

test.beforeEach(async () => {
  await resetShop();
  await createCatalog(await createAccount("Meera", { admin: true }));
});

test("you may also like, and what you looked at before", async ({ page }) => {
  await page.goto("/products/classic-tee");
  await expect(page.getByRole("heading", { name: "Classic Tee", level: 1 })).toBeVisible();
  // The only tee: nothing like it, and nothing viewed before it
  await expect(page.getByRole("heading", { name: "You may also like" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Recently viewed" })).toHaveCount(0);

  await page.goto("/products/zip-up-hoodie");
  const alike = page.getByRole("region", { name: "You may also like" });
  await expect(alike.getByRole("link", { name: /Fleece Pullover Hoodie/ })).toBeVisible();
  await expect(alike.getByRole("link", { name: /Classic Tee/ })).toHaveCount(0);   // another category
  const viewed = page.getByRole("region", { name: "Recently viewed" });
  await expect(viewed.getByRole("link", { name: /Classic Tee/ })).toBeVisible();
  await expect(viewed.getByRole("link", { name: /Zip-Up Hoodie/ })).toHaveCount(0);   // the one on screen

  // The home page: newest first
  await page.goto("/");
  const links = page.getByRole("region", { name: "Recently viewed" }).getByRole("link");
  await expect(links).toHaveCount(2);
  await expect(links.first()).toContainText("Zip-Up Hoodie");

  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.getByRole("heading", { name: "Recently viewed" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "New arrivals" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recently viewed" })).toHaveCount(0);
});
