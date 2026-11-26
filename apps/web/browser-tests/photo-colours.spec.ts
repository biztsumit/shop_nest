import { expect, test } from "@playwright/test";
import { api, createAccount, logIn, resetShop, type Account } from "./support";

// The admin tags a photo with a colour; a shopper picking that colour sees it first.

let admin: Account;
let productId: string;
const photo = (name: string, colour: string | null = null) => ({ url: `https://picsum.photos/seed/${name}/800/800`, alt: `Boxy Tee ${name}`, colour });

test.beforeEach(async () => {
  await resetShop();
  admin = await createAccount("Meera", { admin: true });
  ({ id: productId } = await api<{ id: string }>("/admin/products", {
    method: "POST",
    token: admin.token,
    body: {
      name: "Boxy Tee", slug: "boxy-tee", status: "ACTIVE",
      variants: [{ options: { size: "M", colour: "Navy" }, price: 49900, stock: 5 }, { options: { size: "M", colour: "Black" }, price: 49900, stock: 5 }],
      images: [photo("front"), photo("in navy", "Navy"), photo("in black")],
    },
  }));
});

test("picking a colour shows its photos", async ({ page, browser }) => {
  // The third photo is the black one: the admin tags it
  const office = await (await browser.newContext()).newPage();
  await logIn(office, admin, `/admin/products/${productId}`);
  await expect(office.getByText("Tag a photo with a colour")).toBeVisible();
  await office.getByLabel("Colour of photo 3").selectOption("Black");
  await expect(office.getByText("Photos saved")).toBeVisible();

  await page.goto("/products/boxy-tee");
  const main = page.locator(".aspect-square img").first();   // the big photo
  // Navy is picked to start with: its photo first, then the two for every colour
  await expect(page.getByRole("button", { name: "Navy", pressed: true })).toBeVisible();
  await expect(main).toHaveAttribute("alt", "Boxy Tee in navy");
  await expect(page.getByRole("group", { name: "Photos" }).getByRole("button")).toHaveCount(2);

  await page.getByRole("button", { name: "Black" }).click();
  await expect(main).toHaveAttribute("alt", "Boxy Tee in black");
  await page.getByRole("button", { name: "Photo 2" }).click();
  await expect(main).toHaveAttribute("alt", "Boxy Tee front");
});
