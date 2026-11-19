import { expect, test } from "@playwright/test";
import { checkOut, courierUpdate, createAccount, createCatalog, logIn, resetShop, type Account } from "./support";

// Cash on delivery, from both sides: the shopper orders, the admin books the parcel with
// Shiprocket, the courier's updates move the order on, and the shopper follows the parcel and
// gets the invoice once it's delivered (and paid); a refund the admin records then comes with a
// credit note the shopper can download.

let admin: Account;
test.beforeEach(async () => {
  await resetShop();
  admin = await createAccount("Meera", { admin: true });
  await createCatalog(admin);
});

test("ordered with cash on delivery, booked by the admin, tracked to the door", async ({ page, browser }) => {
  const riya = await createAccount("Riya");
  await logIn(page, riya, "/products/classic-tee");
  await checkOut(page);
  await page.getByRole("radio", { name: /Cash on delivery/ }).check();
  await page.getByRole("button", { name: "Place order · pay ₹597 on delivery" }).click();   // ₹499 + ₹49 delivery + ₹49 fee

  await expect(page.getByText("Confirmed! Please keep ₹597 ready")).toBeVisible();
  const number = /SN\d+/.exec(page.url())![0];

  // The admin, in a browser of their own
  const office = await (await browser.newContext()).newPage();
  await logIn(office, admin, `/admin/orders/${number}`);
  await expect(office.getByRole("heading", { name: `Order ${number}` })).toBeVisible();
  await office.getByRole("button", { name: "Book with Shiprocket" }).click();
  await expect(office.getByText("Booked with Shiprocket")).toBeVisible();
  await expect(office.getByRole("link", { name: "Print label" })).toBeVisible();
  const awb = (await office.getByText(/^7799\d{8}$/).textContent())!;

  // Booked: the shopper can't cancel any more (they confirm, and the shop says why not)
  await page.reload();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Cancel order" }).click();
  await expect(page.getByText("already being packed for the courier")).toBeVisible();

  // The courier picks it up and delivers it (Shiprocket's webhook)
  await courierUpdate(awb, "PICKED UP", "2036-11-19 11:00:00");
  await courierUpdate(awb, "DELIVERED", "2036-11-20 15:30:00");

  await office.reload();
  await expect(office.getByText("Delivered", { exact: true }).first()).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "Your parcel" })).toBeVisible();
  await expect(page.getByText("Delhivery Surface")).toBeVisible();
  await expect(page.getByText(awb)).toBeVisible();
  await expect(page.getByText("Delivered and paid")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download invoice (PDF)" })).toBeVisible();

  // Part of it comes back: the admin records the refund they paid by UPI, which issues a credit
  // note against the invoice, and the shopper can download it
  await office.reload();
  await office.getByLabel("Amount (₹)").fill("100");
  await office.getByLabel("Reason").fill("Late delivery");
  await office.getByLabel("How you paid it back").fill("UPI 412345678901");
  office.once("dialog", (dialog) => void dialog.accept());
  await office.getByRole("button", { name: "Record refund" }).click();
  await expect(office.getByText("Recorded a refund of ₹100")).toBeVisible();
  await expect(office.getByText(/^CN\d{4}-000001$/)).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "Refunds" })).toBeVisible();
  const creditNote = (await page.getByText(/^CN\d{4}-000001$/).textContent())!;
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: `Download credit note ${creditNote} (PDF)` }).click();
  expect((await download).suggestedFilename()).toBe(`credit-note-${creditNote}.pdf`);
});
