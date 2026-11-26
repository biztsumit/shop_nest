import { describe, expect, it } from "vitest";
import { colourOf, photoFor, photosFor } from "./photos.js";

const photos = [
  { url: "main", colour: null },
  { url: "navy-1", colour: "Navy" },
  { url: "label", colour: null },
  { url: "navy-2", colour: "Navy" },
  { url: "black", colour: "Black" },
];
const urls = (list: Array<{ url: string }>) => list.map((p) => p.url);

describe("photos per colour", () => {
  it("shows the picked colour's photos first, then the untagged ones", () => {
    expect(urls(photosFor(photos, "Navy"))).toEqual(["navy-1", "navy-2", "main", "label"]);
    expect(urls(photosFor(photos, "Black"))).toEqual(["black", "main", "label"]);
  });

  it("a colour without photos, or none picked, shows the untagged ones, or all if every photo is tagged", () => {
    expect(urls(photosFor(photos, "White"))).toEqual(["main", "label"]);
    expect(urls(photosFor(photos, null))).toEqual(["main", "label"]);
    const tagged = photos.filter((p) => p.colour);
    expect(urls(photosFor(tagged, "White"))).toEqual(["navy-1", "navy-2", "black"]);
    expect(photosFor([], "Navy")).toEqual([]);
  });

  it("picks the photo for a cart line from the variant's colour", () => {
    expect(photoFor(photos, { size: "M", colour: "Black" })?.url).toBe("black");
    expect(photoFor(photos, { size: "M", color: "Navy" })?.url).toBe("navy-1");
    expect(photoFor(photos, { size: "M" })?.url).toBe("main");
    expect(photoFor([], { colour: "Navy" })).toBeNull();
    expect(colourOf({ size: "M" })).toBeNull();
  });
});
