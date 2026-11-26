import { describe, expect, it } from "vitest";
import { parseViewed, productLookupQuerySchema, RECENTLY_VIEWED_MAX, rememberViewed } from "./recommendations.js";

describe("recently viewed", () => {
  it("puts the product just opened first, once, and keeps the newest few", () => {
    expect(rememberViewed(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
    expect(rememberViewed([], "a")).toEqual(["a"]);
    const full = Array.from({ length: RECENTLY_VIEWED_MAX }, (_, i) => `p-${i}`);
    const next = rememberViewed(full, "new");
    expect(next).toHaveLength(RECENTLY_VIEWED_MAX);
    expect(next[0]).toBe("new");
    expect(next).not.toContain(`p-${RECENTLY_VIEWED_MAX - 1}`);
  });

  it("reads back what the browser kept, ignoring anything odd", () => {
    expect(parseViewed('["classic-tee","zip-up-hoodie"]')).toEqual(["classic-tee", "zip-up-hoodie"]);
    expect(parseViewed(null)).toEqual([]);
    expect(parseViewed("not json")).toEqual([]);
    expect(parseViewed('{"a":1}')).toEqual([]);
    expect(parseViewed('["ok-slug","Not A Slug!"]')).toEqual(["ok-slug"]);
  });

  it("looks up a list of slugs, without repeats", () => {
    expect(productLookupQuerySchema.parse({ slugs: "a-tee, b-mug,a-tee" }).slugs).toEqual(["a-tee", "b-mug"]);
    expect(productLookupQuerySchema.safeParse({ slugs: "" }).success).toBe(false);
    expect(productLookupQuerySchema.safeParse({ slugs: "Bad Slug" }).success).toBe(false);
  });
});
