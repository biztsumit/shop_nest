import { describe, expect, it } from "vitest";
import { parseSizeGuideText, sizeGuideSchema, sizeGuideText } from "./size-guide.js";

describe("size guides", () => {
  const text = "Size | Chest (in) | Length (in)\n\nS | 36 | 27\n M|38|28 ";

  it("reads the admin's text: the first line names the columns", () => {
    expect(parseSizeGuideText(text, " Measure under the arms. ")).toEqual({
      columns: ["Size", "Chest (in)", "Length (in)"],
      rows: [["S", "36", "27"], ["M", "38", "28"]],
      note: "Measure under the arms.",
    });
    expect(parseSizeGuideText("  \n ")).toBeNull();
  });

  it("writes it back the same way", () => {
    const guide = parseSizeGuideText(text)!;
    expect(parseSizeGuideText(sizeGuideText(guide))).toEqual(guide);
    expect(sizeGuideText(null)).toBe("");
  });

  it("wants a value in every column of every row", () => {
    const ragged = sizeGuideSchema.safeParse(parseSizeGuideText("Size | Chest\nS | 36\nM"));
    expect(ragged.error?.issues[0]).toMatchObject({ path: ["rows"], message: "every size needs a value in every column" });
    expect(sizeGuideSchema.safeParse(parseSizeGuideText("Size")).success).toBe(false);
    expect(sizeGuideSchema.safeParse(parseSizeGuideText("Size | Chest")).success).toBe(false);   // no sizes
  });
});
