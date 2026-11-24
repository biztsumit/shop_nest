import { expect, test } from "@playwright/test";
import { api, createAccount, createCatalog, deliveredOrder, logIn, resetShop, type Account } from "./support";

// A size exchange: the shopper swaps a hoodie in M for an L, the shop gets the M back and sends
// the L as a replacement order, which the shopper can follow from the return.

let admin: Account;
test.beforeEach(async () => {
  await resetShop();
  admin = await createAccount("Meera", { admin: true });
  await createCatalog(admin);
});

test("a hoodie swapped for the next size up", async ({ page, browser }) => {
  const riya = await createAccount("Riya");
  const number = await deliveredOrder(riya, admin, { slug: "zip-up-hoodie", quantity: 1 });

  await logIn(page, riya, `/account/orders/${number}`);
  await page.getByRole("button", { name: "Return items" }).click();
  await page.getByRole("radio", { name: "An exchange for another size or colour" }).check();
  await page.getByRole("checkbox", { name: /Zip-Up Hoodie/ }).check();
  await page.getByLabel("Replacement for Zip-Up Hoodie").selectOption({ label: "L" });
  await page.getByLabel("Why?").selectOption({ label: "Doesn't fit" });
  await expect(page.getByText("We'll set the replacement aside now and send it, delivery free, once the items are back with us.")).toBeVisible();
  await page.getByRole("button", { name: "Request exchange" }).click();
  const request = page.getByRole("region", { name: /^Return RT\d+$/ });
  await expect(request.getByText("Exchange RT")).toBeVisible();
  await expect(request.getByText("→ L")).toBeVisible();
  const returnNumber = (await request.getAttribute("aria-label"))!.replace("Return ", "");

  // Back at the shop; the admin sends the replacement
  await api(`/admin/returns/${returnNumber}/approve`, { method: "POST", token: admin.token });
  await api(`/admin/returns/${returnNumber}/receive`, { method: "POST", token: admin.token });
  const office = await (await browser.newContext()).newPage();
  await logIn(office, admin, `/admin/orders/${number}`);
  const card = office.getByRole("region", { name: `Return ${returnNumber}` });
  office.once("dialog", (dialog) => void dialog.accept());
  await card.getByRole("button", { name: "Send replacement" }).click();
  await expect(card.getByText("Exchanged")).toBeVisible();
  await expect(card.getByRole("link", { name: /Replacement order SN\d+/ })).toBeVisible();

  // The shopper follows the replacement from the return
  await page.reload();
  await expect(request.getByText("Exchanged")).toBeVisible();
  await request.getByRole("link", { name: /Track the replacement/ }).click();
  await expect(page.getByText(`The replacement for your exchange ${returnNumber}`)).toBeVisible();
  await expect(page.getByText("Paid with store credit", { exact: true })).toBeVisible();
});
