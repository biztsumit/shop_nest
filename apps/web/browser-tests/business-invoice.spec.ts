import { expect, test } from "@playwright/test";
import { checkOut, createAccount, createCatalog, logIn, resetShop } from "./support";

// A business buyer gives its GSTIN at checkout; the order (and its invoice) carry it.

test.beforeEach(async () => {
  await resetShop();
  await createCatalog(await createAccount("Meera", { admin: true }));
});

test("a GST invoice for a business, checked as it's typed", async ({ page }) => {
  const riya = await createAccount("Riya");
  await logIn(page, riya, "/products/classic-tee");
  await checkOut(page);   // to Pune, Maharashtra
  await page.getByRole("button", { name: "Back" }).click();

  await page.getByRole("checkbox", { name: /GST invoice for my business/ }).check();
  const gstin = page.getByRole("textbox", { name: "GSTIN" });
  const next = page.getByRole("button", { name: "Continue to payment" });
  // Pressed with nothing filled in: it says what's missing, and stays here
  await next.click();
  await expect(page.getByText("Enter your business's GSTIN.")).toBeVisible();
  await expect(page.getByText("Enter the business name, as registered for GST.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Check your order" })).toBeVisible();

  await gstin.fill("27AAPFU0939F1ZW");   // one character wrong
  await expect(page.getByText("That isn't a valid GSTIN: check it for typos.")).toBeVisible();
  await gstin.fill("29ABCDE1234F1ZW");   // a real-looking GSTIN, from Karnataka
  await expect(page.getByText("This GSTIN is registered in Karnataka. Choose a delivery address in Karnataka")).toBeVisible();
  await next.click();
  await expect(page.getByRole("heading", { name: "Check your order" })).toBeVisible();   // still here

  await gstin.fill("27aapfu0939f1zv");   // Maharashtra, typed in small letters
  await page.getByLabel("Business name (as registered for GST)").fill("Acme Traders Pvt Ltd");
  await expect(page.getByText("GST invoice for Acme Traders Pvt Ltd, GSTIN 27AAPFU0939F1ZV")).toBeVisible();   // the summary
  await next.click();
  await page.getByRole("radio", { name: /Cash on delivery/ }).check();
  await page.getByRole("button", { name: /Place order · pay .* on delivery/ }).click();

  await expect(page.getByText(/Confirmed!/)).toBeVisible();
  // (The checkout page is kept, hidden, for the back button: only the visible copy counts)
  await expect(page.getByText("GST invoice for Acme Traders Pvt Ltd, GSTIN 27AAPFU0939F1ZV").filter({ visible: true })).toBeVisible();
});
