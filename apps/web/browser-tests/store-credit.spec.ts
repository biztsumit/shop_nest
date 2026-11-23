import { expect, test } from "@playwright/test";
import { api, createAccount, createCatalog, deliveredOrder, logIn, resetShop, type Account } from "./support";

// Store credit, round trip: a return refunded to store credit (the shopper's choice), seen on the
// Store credit page, then spent at checkout on an order it pays for entirely.

let admin: Account;
test.beforeEach(async () => {
  await resetShop();
  admin = await createAccount("Meera", { admin: true });
  await createCatalog(admin);
});

test("a return refunded to store credit, spent on the next order", async ({ page, browser }) => {
  const riya = await createAccount("Riya");
  const number = await deliveredOrder(riya, admin);

  // Both tees back, the refund to store credit
  await logIn(page, riya, `/account/orders/${number}`);
  await page.getByRole("button", { name: "Return items" }).click();
  await page.getByRole("checkbox", { name: /Classic Tee/ }).check();
  await page.getByLabel("Why?").selectOption({ label: "Doesn't fit" });
  await page.getByRole("radio", { name: /Store credit/ }).check();
  await expect(page.getByText("We'll refund ₹998 to your store credit once the items are back with us.")).toBeVisible();
  await page.getByRole("button", { name: "Request return" }).click();
  const request = page.getByRole("region", { name: /^Return RT\d+$/ });
  await expect(request.getByText("Refund to store credit")).toBeVisible();
  const returnNumber = (await request.getAttribute("aria-label"))!.replace("Return ", "");

  // Approved and back at the shop; the admin gives the store credit (no reference: no money left the shop)
  await api(`/admin/returns/${returnNumber}/approve`, { method: "POST", token: admin.token });
  await api(`/admin/returns/${returnNumber}/receive`, { method: "POST", token: admin.token });
  const office = await (await browser.newContext()).newPage();
  await logIn(office, admin, `/admin/orders/${number}`);
  const card = office.getByRole("region", { name: `Return ${returnNumber}` });
  await expect(card.getByLabel("How you paid it back")).toHaveCount(0);
  office.once("dialog", (dialog) => void dialog.accept());
  await card.getByRole("button", { name: "Give store credit of ₹998" }).click();
  await expect(card.getByText("Refunded", { exact: true })).toBeVisible();

  // There at once
  await page.goto("/account/store-credit");
  await expect(page.getByTestId("store-credit-balance")).toHaveText("₹998");
  await expect(page.getByText(`Refund · ${number}`)).toBeVisible();

  // A tee and delivery (₹548), paid entirely with store credit: no Razorpay
  await page.goto("/products/classic-tee");
  await page.getByRole("button", { name: "Add to cart" }).click();
  await page.getByRole("link", { name: "Checkout" }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await expect(page.getByRole("checkbox", { name: /Use my store credit \(₹998\)/ })).toBeChecked();
  const summary = page.getByRole("complementary", { name: "Order summary" });
  await expect(summary.getByText("To pay now")).toBeVisible();
  await expect(summary.getByText("₹0")).toBeVisible();
  await page.getByRole("button", { name: "Place order · paid with store credit" }).click();
  await expect(page).toHaveURL(/\/account\/orders\/SN\d+/);
  await expect(page.getByText("Paid with store credit", { exact: true })).toBeVisible();

  await page.goto("/account/store-credit");
  await expect(page.getByTestId("store-credit-balance")).toHaveText("₹450");
});
