import { WEB_URL } from "./settings.mjs";

// Runs once, after the servers are up and before the first test. `next dev` compiles each page
// the first time it's asked for, which can take longer than a test is willing to wait for a
// button to appear. So every page the tests visit is asked for once here, and compiled now.
// (Which product or order doesn't matter: a "not found" page compiles the route all the same.)
const PAGES = ["/", "/login", "/products?search=tee", "/products/warm-up", "/checkout", "/account/orders/SN000000", "/admin/orders/SN000000"];

export default async function warmUp(): Promise<void> {
  for (const path of PAGES) {
    await fetch(`${WEB_URL}${path}`, { signal: AbortSignal.timeout(120_000) }).catch((err: unknown) => {
      console.warn(`Warm-up of ${path} failed (the test will compile it instead): ${String(err)}`);
    });
  }
}
