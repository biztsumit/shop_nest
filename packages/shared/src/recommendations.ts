import { z } from "zod";
import { slugSchema } from "./catalog.js";

// "You may also like": how many products the product page suggests
export const SIMILAR_PRODUCTS = 4;

// "Recently viewed" is kept in the shopper's own browser (no tracking service, nothing stored on
// the server): the slugs of the last products opened, newest first.
export const RECENTLY_VIEWED_MAX = 12;

// A product just opened goes to the front of the list (once), the oldest falls off the end
export const rememberViewed = (list: string[], slug: string): string[] =>
  [slug, ...list.filter((s) => s !== slug)].slice(0, RECENTLY_VIEWED_MAX);

// What the browser keeps, read back safely: anything that isn't a list of slugs is ignored
export const parseViewed = (stored: string | null): string[] => {
  try {
    const list = z.array(z.string()).parse(JSON.parse(stored ?? "[]"));
    return list.filter((s) => slugSchema.safeParse(s).success).slice(0, RECENTLY_VIEWED_MAX);
  } catch {
    return [];
  }
};

// GET /api/products/lookup?slugs=classic-tee,zip-up-hoodie: those products' cards, in that order
export const productLookupQuerySchema = z.object({
  slugs: z
    .string()
    .transform((s) => [...new Set(s.split(",").map((slug) => slug.trim()).filter(Boolean))])
    .pipe(z.array(slugSchema).min(1, "name at least one product").max(RECENTLY_VIEWED_MAX)),
});

export type ProductLookupQuery = z.infer<typeof productLookupQuerySchema>;
