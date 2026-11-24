import { authResponseSchema } from "@shop/shared";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { API_URL, databaseUrl, FAKE_RAZORPAY_URL, FAKE_SHIPROCKET_URL, SHIPROCKET_WEBHOOK_TOKEN, WEB_URL } from "./settings.mjs";

// Helpers for the browser tests. Set-up goes through the API (as an admin's clicks would), so
// the tests spend their time on what they're about. Only what no endpoint offers (making
// someone an admin, confirming an email) is done in the database directly.

// allowExitOnIdle: the test worker can finish without anyone closing it (test files share it)
const pool = new pg.Pool({ connectionString: databaseUrl(), max: 2, allowExitOnIdle: true });

// Every table emptied, queued jobs dropped, both fakes back to their first state, and the web
// server's cached catalog dropped
export const resetShop = async (): Promise<void> => {
  const { rows } = await pool.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'",
  );
  await pool.query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(", ")} CASCADE`);
  await pool.query("DELETE FROM pgboss.job").catch(() => undefined);   // not there before the first start
  await Promise.all([fake(FAKE_RAZORPAY_URL, "reset"), fake(FAKE_SHIPROCKET_URL, "reset")]);
  // The web server's cached catalog is the previous test's (other ids): drop it
  const dropped = await fetch(`${WEB_URL}/test-support/reset-cache`, { method: "POST" });
  if (!dropped.ok) throw new Error(`Dropping the web server's cached catalog failed: ${dropped.status}`);
};

const fake = async <T>(base: string, path: string, body: object = {}): Promise<T> => {
  const res = await fetch(`${base}/__fake/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`fake ${base} ${path}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
};

// Calls the test API directly (not through the browser)
export const api = async <T = unknown>(path: string, { method = "GET", body, token, headers = {} }: { method?: string; body?: object; token?: string; headers?: Record<string, string> } = {}): Promise<T> => {
  const res = await fetch(`${API_URL}/api${path}`, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
};

export type Account = { id: string; name: string; email: string; password: string; token: string };

// A signed-up account; `verified` = email confirmed (needed for cash on delivery)
export const createAccount = async (name: string, { admin = false, verified = true } = {}): Promise<Account> => {
  const email = `${name.toLowerCase()}@example.com`;
  const password = "correct horse battery";
  const { user, accessToken } = authResponseSchema.parse(await api("/auth/register", { method: "POST", body: { name, email, password } }));
  if (verified) await pool.query("UPDATE users SET email_verified_at = now() WHERE id = $1", [user.id]);
  if (admin) await pool.query("UPDATE users SET role = 'ADMIN' WHERE id = $1", [user.id]);
  return { id: user.id, name, email, password, token: accessToken };
};

// A small catalog, made by an admin through the API: two hoodies and a tee, on sale
export const createCatalog = async (admin: Account): Promise<void> => {
  const category = async (name: string, slug: string) =>
    (await api<{ id: string }>("/admin/categories", { method: "POST", token: admin.token, body: { name, slug } })).id;
  const product = (categoryId: string, name: string, slug: string, price: number, sizes: string[]) =>
    api("/admin/products", {
      method: "POST",
      token: admin.token,
      body: {
        name, slug, status: "ACTIVE", categoryId, hsnCode: "6110", gstRate: 5,
        variants: sizes.map((size) => ({ options: { size }, sku: `${slug}-${size}`.toUpperCase(), price, stock: 10 })),
      },
    });
  const hoodies = await category("Hoodies", "hoodies");
  const tees = await category("T-shirts", "t-shirts");
  await product(hoodies, "Zip-Up Hoodie", "zip-up-hoodie", 199900, ["M", "L"]);
  await product(hoodies, "Fleece Pullover Hoodie", "fleece-pullover-hoodie", 189900, ["M"]);
  await product(tees, "Classic Tee", "classic-tee", 49900, ["M"]);
};

// Logs in through the login page, then waits until the header knows who's there
export const logIn = async (page: Page, account: Account, next = "/"): Promise<void> => {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
};

// Razorpay's Checkout window, faked IN THE BROWSER: the page asks for checkout.razorpay.com's
// script as usual, and gets this stand-in. Its "payment" is made by the fake Razorpay server,
// which signs it with the test key, so our API's real signature check still runs.
// The page loads that script once, so what the shopper does is decided when the window opens:
// see razorpayWillBe.
export const fakeRazorpayCheckout = async (page: Page): Promise<void> => {
  await page.exposeFunction("__fakeRazorpayPay", (orderId: string) =>
    fake<{ payment: { id: string }; signature: string }>(FAKE_RAZORPAY_URL, "pay", { order_id: orderId }));
  await page.route("https://checkout.razorpay.com/v1/checkout.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `
        window.Razorpay = class {
          constructor(options) { this.options = options; }
          on() {}
          open() {
            const o = this.options;
            if (window.__razorpayOutcome === "cancel") { setTimeout(() => o.modal.ondismiss(), 50); return; }
            window.__fakeRazorpayPay(o.order_id).then(({ payment, signature }) =>
              o.handler({ razorpay_order_id: o.order_id, razorpay_payment_id: payment.id, razorpay_signature: signature }));
          }
        };`,
    }));
};

// From the product page to the payment step, with a new delivery address
// `to`: where it goes (the fake couriers answer by PIN code: 19xxxx no cash on delivery)
export const checkOut = async (page: Page, to = { city: "Pune", pincode: "411001", state: "Maharashtra" }): Promise<void> => {
  await page.getByRole("button", { name: "Add to cart" }).click();
  await page.getByRole("link", { name: "Checkout" }).click();

  await expect(page.getByRole("heading", { name: "Where should we deliver?" })).toBeVisible();
  await page.getByLabel("Full name").fill("Riya Rao");
  await page.getByLabel("Mobile number").fill("9876543210");
  await page.getByLabel("Flat, house, building").fill("4 Lake View");
  await page.getByLabel("City").fill(to.city);
  await page.getByLabel("PIN code").fill(to.pincode);
  await page.getByLabel("State").selectOption(to.state);
  await page.getByRole("button", { name: "Add address" }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  await expect(page.getByRole("heading", { name: "Check your order" })).toBeVisible();
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await expect(page.getByRole("heading", { name: "Payment" })).toBeVisible();
};

// What the shopper does in the next Razorpay window: pays (the default), or closes it
export const razorpayWillBe = (page: Page, outcome: "paid" | "closed"): Promise<void> =>
  page.evaluate((cancel) => {
    (window as unknown as { __razorpayOutcome?: string }).__razorpayOutcome = cancel ? "cancel" : "pay";
  }, outcome === "closed");

// Shiprocket's tracking webhook, as Shiprocket would send it
export const courierUpdate = (awb: string, status: string, date: string) =>
  api("/webhooks/courier", {
    method: "POST",
    headers: { "x-api-key": SHIPROCKET_WEBHOOK_TOKEN },
    body: { awb, current_status: status, shipment_status: status, scans: [{ date, activity: status, location: "Pune", "sr-status-label": status }] },
  });


// A cash-on-delivery order of two Classic Tees (₹499 each), or `quantity` of the first size of
// product `slug`, shipped and delivered, set up through the API. Returns its number.
export const deliveredOrder = async (shopper: Account, admin: Account, { slug = "classic-tee", quantity = 2 } = {}): Promise<string> => {
  const product = await api<{ variants: Array<{ id: string }> }>(`/products/${slug}`);
  const address = await api<{ id: string }>("/addresses", {
    method: "POST",
    token: shopper.token,
    body: { fullName: `${shopper.name} Rao`, phone: "9876543210", line1: "4 Lake View", city: "Pune", state: "Maharashtra", pincode: "411001" },
  });
  await api("/cart/items", { method: "POST", token: shopper.token, body: { variantId: product.variants[0]!.id, quantity } });
  const order = await api<{ number: string }>("/orders", {
    method: "POST",
    token: shopper.token,
    headers: { "idempotency-key": crypto.randomUUID() },
    body: { addressId: address.id, paymentMethod: "COD" },
  });
  await api(`/admin/orders/${order.number}/ship`, { method: "POST", token: admin.token });
  await api(`/admin/orders/${order.number}/deliver`, { method: "POST", token: admin.token });
  return order.number;
};
