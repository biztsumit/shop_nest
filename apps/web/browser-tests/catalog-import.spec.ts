import { expect, test } from "@playwright/test";
import { createAccount, createCatalog, logIn, resetShop, type Account } from "./support";

// The admin updates stock and adds a size from a spreadsheet: a file with a mistake saves
// nothing; the fixed file is previewed, then applied. The dashboard shows what's running low.

let admin: Account;
test.beforeEach(async () => {
  await resetShop();
  admin = await createAccount("Meera", { admin: true });
  await createCatalog(admin);   // every variant: 10 in stock
});

const csv = (rows: string[]) => ({ name: "stock.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });

test("stock from a spreadsheet: checked, previewed, then saved", async ({ page }) => {
  await logIn(page, admin, "/admin/products");
  await page.getByRole("link", { name: "Import CSV" }).click();
  await expect(page.getByRole("heading", { name: "Import products" })).toBeVisible();
  const file = page.getByLabel("CSV file");

  // A mistake: nothing can be applied
  await file.setInputFiles(csv(["product_slug,options,stock,price", "classic-tee,size=M,lots,", "zip-up-hoodie,size=XL,4,"]));
  const problems = page.getByRole("alert").filter({ hasText: "Nothing was saved" });
  await expect(problems).toContainText("Line 2: stock must be a whole number, like 12");
  await expect(problems).toContainText("Line 3: zip-up-hoodie has no size XL yet: give the new variant a price");
  await expect(page.getByRole("button", { name: /^Apply/ })).toHaveCount(0);

  // Fixed: the preview says what would change
  await file.setInputFiles(csv(["product_slug,options,stock,price", "classic-tee,size=M,3,", "zip-up-hoodie,size=XL,4,2099", "zip-up-hoodie,size=M,10,"]));
  await expect(page.getByText("1 variant changed, 1 variant added; 1 row unchanged.")).toBeVisible();
  await expect(page.getByRole("row", { name: /Classic Tee size M stock 10 → 3/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Zip-Up Hoodie new size XL new variant: ₹2,099, 4 in stock/ })).toBeVisible();
  await page.getByRole("button", { name: "Apply 2 changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();

  // Classic Tee is down to 3, under its "warn at" 5: on the dashboard
  await page.getByRole("link", { name: "Dashboard" }).click();
  const low = page.getByRole("heading", { name: /Running low/ }).locator("xpath=../..");
  await expect(low.getByRole("link", { name: /Classic Tee · M\s*3 left/ })).toBeVisible();

  // The editor shows the new size, and its "warn at"
  await page.getByRole("link", { name: "Products" }).click();
  await page.getByRole("link", { name: /Zip-Up Hoodie/ }).click();
  await expect(page.getByLabel("Stock of XL")).toHaveValue("4");
  await expect(page.getByLabel("Warn when XL has this many left")).toHaveValue("5");
});
