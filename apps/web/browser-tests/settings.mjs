// Settings shared by playwright.config.ts, the start scripts and the tests.
//
// The browser tests run a COMPLETE, separate copy of the shop: its own database
// (shop_nest_browser_test), API (port 4200) and web app (port 4300). Your dev servers (4000,
// 4100) and the API tests' database are never touched. Payments and parcels go to the same fake
// Razorpay and Shiprocket servers the API tests use (ports 4999 and 4998), so the browser tests
// and `npm run test:e2e` can't run at the same moment.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const WEB_PORT = 4300;
export const API_PORT = 4200;
export const WEB_URL = `http://localhost:${WEB_PORT}`;
export const API_URL = `http://localhost:${API_PORT}`;

// The fake services (apps/api/test/support/fake-*.ts) and the made-up keys they accept
export const FAKE_RAZORPAY_URL = "http://127.0.0.1:4999";
export const FAKE_SHIPROCKET_URL = "http://127.0.0.1:4998";
export const SHIPROCKET_WEBHOOK_TOKEN = "fake-courier-webhook-token-0123";

// apps/api/, from apps/web (where Playwright, and the servers it starts, always run). Not from
// import.meta.url: Playwright loads this file as CommonJS, where that doesn't exist.
export const API_DIR = path.resolve(process.cwd(), "../api") + path.sep;

// The database: the API tests' DATABASE_URL (from the environment in CI, or apps/api/.env.test
// on a developer machine) with the database name changed. Refuses anything not ending in _test.
export const databaseUrl = () => {
  let base = process.env.DATABASE_URL;
  const envTest = `${API_DIR}.env.test`;
  if (!base && existsSync(envTest)) {
    base = readFileSync(envTest, "utf8").match(/^DATABASE_URL=(.+)$/m)?.[1]?.trim().replace(/^["']|["']$/g, "");
  }
  if (!base) throw new Error("Browser tests need DATABASE_URL (or apps/api/.env.test), like the API tests.");
  const url = new URL(base);
  url.pathname = "/shop_nest_browser_test";
  return url.toString();
};

// Everything the browser tests' API runs with. NODE_ENV=test: quiet logs, and the API reads
// apps/api/.env.test rather than your .env (these values win over both anyway).
export const apiEnv = () => ({
  NODE_ENV: "test",
  PORT: String(API_PORT),
  DATABASE_URL: databaseUrl(),
  WEB_ORIGIN: WEB_URL,
  JWT_SECRET: "browser-tests-only-secret-0123456789-abcdefghijklmnop",
  // Every request comes from this one machine: don't let the rate limit get in the way
  RATE_LIMIT_PER_MINUTE: "10000",
  AUTH_RATE_LIMIT_PER_MINUTE: "10000",
  EMAIL_TRANSPORT: "memory",
  EMAIL_REDIRECT_TO: "",
  JOB_SCHEDULES_ENABLED: "false",
  RAZORPAY_KEY_ID: "rzp_test_fakekey000000",
  RAZORPAY_KEY_SECRET: "fake-secret-for-tests-only",
  RAZORPAY_WEBHOOK_SECRET: "fake-webhook-secret-for-tests",
  RAZORPAY_API_URL: FAKE_RAZORPAY_URL,
  SHIPROCKET_EMAIL: "api-user@shop.test",
  SHIPROCKET_PASSWORD: "fake-shiprocket-password",
  SHIPROCKET_WEBHOOK_TOKEN,
  SHIPROCKET_API_URL: FAKE_SHIPROCKET_URL,
  SHIPROCKET_PICKUP_PINCODE: "560058",
  RETURN_TO_NAME: "Shop Nest Returns",
  RETURN_TO_ADDRESS: "Unit 4, Peenya Industrial Area",
  RETURN_TO_CITY: "Bengaluru",
  RETURN_TO_STATE: "Karnataka",
  RETURN_TO_PINCODE: "560058",
  RETURN_TO_PHONE: "9876500000",
  SHOP_LEGAL_NAME: "Shop Nest Test Private Limited",
  SHOP_GSTIN: "29ABCDE1234F1ZW",
  SHOP_ADDRESS: "12 MG Road, Bengaluru 560001",
  CLOUDINARY_CLOUD_NAME: "",
  CLOUDINARY_API_KEY: "",
  CLOUDINARY_API_SECRET: "",
  SENTRY_DSN: "",
  METRICS_TOKEN: "",
});
