import { revalidateTag } from "next/cache";

// BROWSER TESTS ONLY (BROWSER_TEST=1, set by playwright.config.ts; anywhere else this is a 404).
// Each test empties the database and makes a new catalog, with new ids, but this server keeps
// catalog data for minutes ("use cache" in lib/catalog.ts): a product page could still offer
// the previous test's variants. resetShop() calls this to drop that data at once.
export async function POST(): Promise<Response> {
  if (process.env.BROWSER_TEST !== "1") return new Response(null, { status: 404 });
  for (const tag of ["products", "categories"]) revalidateTag(tag, { expire: 0 });
  return new Response(null, { status: 204 });
}
