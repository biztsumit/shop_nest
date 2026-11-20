import { expect, test } from "@playwright/test";
import { courierUpdate, createAccount, createCatalog, deliveredOrder, logIn, resetShop, type Account } from "./support";

// A return, from both sides: the shopper asks to send a tee back, the admin approves it and books
// the courier to collect it, the courier brings it back, the admin records the refund, and the
// shopper sees it refunded with a credit note.

let admin: Account;
test.beforeEach(async () => {
  await resetShop();
  admin = await createAccount("Meera", { admin: true });
  await createCatalog(admin);
});

test("one tee sent back: requested, approved, collected, refunded", async ({ page, browser }) => {
  const riya = await createAccount("Riya");
  const number = await deliveredOrder(riya, admin);

  // The shopper asks, and sees what comes back before sending
  await logIn(page, riya, `/account/orders/${number}`);
  await page.getByRole("button", { name: "Return items" }).click();
  await page.getByRole("checkbox", { name: /Classic Tee/ }).check();
  await page.getByLabel("How many").selectOption("1");
  await page.getByLabel("Why?").selectOption({ label: "Doesn't fit" });
  await expect(page.getByText("We'll refund ₹499 once the items are back with us.")).toBeVisible();
  await page.getByRole("button", { name: "Request return" }).click();
  const request = page.getByRole("region", { name: /^Return RT\d+$/ });
  await expect(request.getByText("Requested")).toBeVisible();
  const returnNumber = (await request.getAttribute("aria-label"))!.replace("Return ", "");

  // The admin finds it in Returns, approves it, and books the pickup
  const office = await (await browser.newContext()).newPage();
  await logIn(office, admin, "/admin/returns");
  await office.getByRole("link", { name: returnNumber }).click();
  const card = office.getByRole("region", { name: `Return ${returnNumber}` });
  await card.getByRole("button", { name: "Approve return" }).click();
  await expect(card.getByText("Approved · awaiting the parcel")).toBeVisible();
  await card.getByRole("button", { name: "Book return pickup" }).click();
  await expect(card.getByText("Delhivery Surface")).toBeVisible();
  const awb = (await card.getByText(/^7799\d{8}$/).textContent())!;

  // The shopper can follow the pickup
  await page.reload();
  await expect(request.getByText(awb)).toBeVisible();

  // The courier brings it back to the shop: received by itself
  await courierUpdate(awb, "RETURN DELIVERED", "2036-11-21 12:00:00");
  await office.reload();
  await expect(card.getByText("Received · to refund")).toBeVisible();

  // Cash on delivery: the admin paid it back by UPI and records that
  await card.getByLabel("How you paid it back").fill("UPI 412345678901");
  office.once("dialog", (dialog) => void dialog.accept());
  await card.getByRole("button", { name: "Record refund of ₹499" }).click();
  await expect(card.getByText("Refunded", { exact: true })).toBeVisible();

  await page.reload();
  await expect(request.getByText("Refunded", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Download credit note CN\d{4}-000001/ })).toBeVisible();
});
