import { defineConfig, devices } from "@playwright/test";
import { API_URL, apiEnv, WEB_PORT, WEB_URL } from "./browser-tests/settings.mjs";

// BROWSER TESTS (npm run test:browser): a real Chromium clicks through the shop the way a
// shopper and an admin would, against a complete separate copy of the shop (see
// browser-tests/settings.mjs). Playwright starts everything below, waits until each answers,
// runs the tests, and stops it all again.
export default defineConfig({
  testDir: "./browser-tests",
  // After the servers start: asks for each page once, so it's compiled before the tests need it
  globalSetup: "./browser-tests/global-setup.ts",
  // One database, emptied before each test: one test at a time
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // In CI only, a failed test is tried once more (and reported as "flaky" if it passes then)
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  // A report to open after a failure, with a trace: every step, the page at that moment, and the
  // network requests (npx playwright show-report)
  reporter: [[process.env.CI ? "github" : "list"], ["html", { open: "never" }]],
  use: {
    baseURL: WEB_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node browser-tests/fake-services.mjs",
      url: "http://127.0.0.1:4998/__fake/requests",
      timeout: 30_000,
    },
    {
      command: "node browser-tests/start-api.mjs",
      url: `${API_URL}/api/health`,
      env: apiEnv(),
      // Migrations and compiling the API come first
      timeout: 180_000,
    },
    {
      // Its own build folder (Next refuses a second dev server on the same one: yours, on 4100),
      // inside node_modules, which file watchers skip: your dev server watching it locked its files
      command: `npx next dev -p ${WEB_PORT}`,
      url: WEB_URL,
      // BROWSER_TEST: switches on the route the tests use to drop cached catalog data
      env: { API_URL, NEXT_DIST_DIR: "node_modules/.cache/next-browser-test", BROWSER_TEST: "1" },
      timeout: 180_000,
    },
  ],
});
