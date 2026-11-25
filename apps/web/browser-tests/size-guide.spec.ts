import { expect, test } from "@playwright/test";
import { api, createAccount, createCatalog, logIn, resetShop, type Account } from "./support";

// The admin writes a size chart for T-shirts and a fit note for the Classic Tee; a shopper sees
// both on the product page, the size they picked highlighted in the chart.

let admin: Account;
test.beforeEach(async () => {
  await resetShop();
  admin = await createAccount("Meera", { admin: true });
  await createCatalog(admin);
});

test("a size chart written by the admin, opened from the product page", async ({ page, browser }) => {
  const office = await (await browser.newContext()).newPage();
  await logIn(office, admin, "/admin/categories");
  const tees = office.getByRole("region", { name: "Category T-shirts" });
  await expect(tees.getByText("no size guide")).toBeVisible();
  await tees.getByRole("button", { name: "Edit" }).click();
  const chart = tees.getByLabel("Size chart");
  await chart.fill("Size | Chest (in)\nM | 38\nL");
  await expect(tees.getByText("The chart every size needs a value in every column.")).toBeVisible();
  await chart.fill("Size | Chest (in) | Length (in)\nS | 36 | 27\nM | 38 | 28\nL | 40 | 29");
  await tees.getByLabel("How to measure (optional)").fill("Measure a tee that fits you well, laid flat.");
  await expect(tees.getByRole("cell", { name: "38" })).toBeVisible();   // the preview
  await tees.getByRole("button", { name: "Save" }).click();
  await expect(tees.getByText("size guide: 3 sizes")).toBeVisible();

  const found = await api<{ data: Array<{ id: string }> }>("/admin/products?search=classic", { token: admin.token });
  await api(`/admin/products/${found.data[0]!.id}`, { method: "PATCH", token: admin.token, body: { fitNote: "Runs small: we suggest a size up." } });

  await page.goto("/products/classic-tee");
  await expect(page.getByText("Runs small: we suggest a size up.")).toBeVisible();
  await page.getByRole("button", { name: "Size guide" }).click();
  const guide = page.getByRole("dialog", { name: "Size guide" });
  await expect(guide.getByRole("columnheader", { name: "Chest (in)" })).toBeVisible();
  await expect(guide.getByText("Measure a tee that fits you well, laid flat.")).toBeVisible();
  // The tee only comes in M: that's the row to compare against
  await expect(guide.locator("tr[aria-current]")).toHaveText(/M\s*38\s*28/);
});
