import { expect, test } from "@playwright/test";
import { checkOut, createAccount, createCatalog, fakeRazorpayCheckout, logIn, razorpayWillBe, resetShop } from "./support";

// Buying and paying online, as a shopper does it: search, pick a size, cart, the three
// checkout steps, Razorpay's window, the order page, the invoice.

test.beforeEach(async () => {
  await resetShop();
  await createCatalog(await createAccount("Meera", { admin: true }));
});

test("finds a hoodie despite a typo, pays online, and downloads the invoice", async ({ page }) => {
  const riya = await createAccount("Riya");
  await fakeRazorpayCheckout(page);
  await logIn(page, riya);

  // The search box suggests as you type, typo forgiven; ↓ and Enter open the first suggestion
  const search = page.getByRole("combobox", { name: "Search products" });
  await search.fill("hoddie");
  await expect(page.getByText("Showing results for “hoodie”")).toBeVisible();
  await expect(page.getByRole("option")).toHaveText([/Zip-Up Hoodie/, /Fleece Pullover Hoodie/, /All in Hoodies/]);
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(page).toHaveURL(/\/products\/zip-up-hoodie$/);

  await page.getByRole("button", { name: "L", exact: true }).click();
  await checkOut(page);
  await page.getByRole("button", { name: /Place order and pay ₹1,999/ }).click();

  // Razorpay's window "paid"; our API checked the signature; the order page thanks the shopper
  await expect(page).toHaveURL(/\/account\/orders\/SN\d+\?paid=1$/);
  await expect(page.getByText("Thank you! Your payment went through")).toBeVisible();
  await expect(page.getByText("Payment received")).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download invoice (PDF)" }).click();
  expect((await download).suggestedFilename()).toMatch(/^invoice-SN\d+\.pdf$/);
});

test("closing Razorpay's window keeps the order, and it can be paid from the order page", async ({ page }) => {
  const riya = await createAccount("Riya");
  await fakeRazorpayCheckout(page);
  await logIn(page, riya, "/products/classic-tee");

  await checkOut(page);
  await razorpayWillBe(page, "closed");
  await page.getByRole("button", { name: /Place order and pay/ }).click();

  await expect(page.getByText("Payment not finished. You can pay from your order page.")).toBeVisible();
  await expect(page).toHaveURL(/\/account\/orders\/SN\d+$/);
  await expect(page.getByText("Your items are held for you")).toBeVisible();

  await razorpayWillBe(page, "paid");
  await page.getByRole("button", { name: /^Pay ₹548/ }).click();   // ₹499 + ₹49 delivery
  await expect(page.getByText("Thank you! Your payment went through")).toBeVisible();
});
