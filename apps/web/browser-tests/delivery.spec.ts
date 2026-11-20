import { expect, test } from "@playwright/test";
import { checkOut, createAccount, createCatalog, logIn, resetShop } from "./support";

// Delivery estimates by PIN code, on the product page and at checkout. The fake couriers answer
// by PIN code: 7xxxxx nobody delivers, 19xxxx no cash on delivery, others 2 to 4 days.

test.beforeEach(async () => {
  await resetShop();
  await createCatalog(await createAccount("Meera", { admin: true }));
});

test("the product page says when it would arrive, and remembers the PIN code", async ({ page }) => {
  await page.goto("/products/classic-tee");
  const delivery = page.getByRole("region", { name: "Delivery" });
  await delivery.getByPlaceholder("PIN code").fill("411001");
  await delivery.getByRole("button", { name: "Check" }).click();
  await expect(delivery.getByText(/Delivery \w{3}, \d+ \w{3} – \w{3}, \d+ \w{3}/)).toBeVisible();
  await expect(delivery.getByText("Cash on delivery available")).toBeVisible();

  // Another product: answered straight away
  await page.goto("/products/zip-up-hoodie");
  await expect(delivery.getByText("Delivering to 411001")).toBeVisible();
  await expect(delivery.getByText("Cash on delivery available")).toBeVisible();

  await delivery.getByRole("button", { name: "Change" }).click();
  await delivery.getByPlaceholder("PIN code").fill("190001");
  await delivery.getByRole("button", { name: "Check" }).click();
  await expect(delivery.getByText("Online payment only at this PIN code")).toBeVisible();

  await delivery.getByRole("button", { name: "Change" }).click();
  await delivery.getByPlaceholder("PIN code").fill("700001");
  await delivery.getByRole("button", { name: "Check" }).click();
  await expect(delivery.getByText("Sorry, our couriers don't deliver to 700001 yet.")).toBeVisible();
});

test("checkout: no cash on delivery where couriers can't collect cash", async ({ page }) => {
  const riya = await createAccount("Riya");
  await logIn(page, riya, "/products/classic-tee");
  await checkOut(page, { city: "Srinagar", pincode: "190001", state: "Jammu and Kashmir" });
  await expect(page.getByRole("radio", { name: /Cash on delivery/ })).toBeDisabled();
  await expect(page.getByText("Couriers can't collect cash at PIN code 190001. Please pay online.")).toBeVisible();
  await expect(page.getByRole("radio", { name: /Pay online now/ })).toBeChecked();
});
