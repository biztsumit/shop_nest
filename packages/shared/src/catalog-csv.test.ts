import { describe, expect, it } from "vitest";
import { parseCsv, parseOptionsCell, readCatalogCsv } from "./catalog-csv.js";

describe("parseCsv", () => {
  it("reads quotes, doubled quotes, commas and line breaks inside quotes, CRLF and a BOM", () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\n"two\nlines",\n')).toEqual({
      rows: [["a", "b"], ["x, y", 'say "hi"'], ["two\nlines", ""]],
    });
  });
  it("keeps the last row without a final line break, and refuses an unclosed quote", () => {
    expect(parseCsv("a,b\n1,2")).toEqual({ rows: [["a", "b"], ["1", "2"]] });
    expect(parseCsv('a\n"open')).toHaveProperty("error");
  });
});

describe("parseOptionsCell", () => {
  it.each([
    ["", {}],
    ["colour=Black;size=M", { colour: "Black", size: "M" }],
    [" Size = XL ; ", { size: "XL" }],
    ["size", null],
    ["size=M;Size=L", null],
  ])("%j → %j", (text, options) => expect(parseOptionsCell(text)).toEqual(options));
});

describe("readCatalogCsv", () => {
  it("reads every column, in any order; empty cells mean none for category, SKU and 'was' price", () => {
    const csv = [
      "options,product_slug,product_name,status,category,hsn_code,gst_rate,sku,price,was_price,stock,low_stock_at",
      "size=M,classic-tee,Classic Tee,active,T-Shirts,6109,5,TEE-M,\"1,299.50\",1999,12,3",
      ",mug,'-Mug-,draft,,,18%,,₹349,,0,0",
    ].join("\n");
    expect(readCatalogCsv(csv)).toEqual({
      errors: [],
      rows: [
        { line: 2, slug: "classic-tee", options: { size: "M" }, name: "Classic Tee", status: "ACTIVE", category: "t-shirts", hsnCode: "6109", gstRate: 5, sku: "TEE-M", price: 129950, wasPrice: 199900, stock: 12, lowStockAt: 3 },
        // The ' the export adds before a leading - is taken off again
        { line: 3, slug: "mug", options: {}, name: "-Mug-", status: "DRAFT", category: null, hsnCode: "", gstRate: 18, sku: null, price: 34900, wasPrice: null, stock: 0, lowStockAt: 0 },
      ],
    });
  });

  it("an empty cell keeps what's there, unless the column can be blank", () => {
    const { rows } = readCatalogCsv("product_slug,options,product_name,status,price,stock,sku,was_price,category\ntee,,,,,,,,\n");
    expect(rows).toEqual([{ line: 2, slug: "tee", options: {}, sku: null, wasPrice: null, category: null }]);
  });

  it("leaves out what has no column (a stock-only file)", () => {
    const { rows } = readCatalogCsv("product_slug,options,stock\nclassic-tee,size=M,40\n\n");
    expect(rows).toEqual([{ line: 2, slug: "classic-tee", options: { size: "M" }, stock: 40 }]);
    expect(Object.keys(rows[0]!).filter((k) => rows[0]![k as keyof (typeof rows)[0]] !== undefined)).toEqual(["line", "slug", "options", "stock"]);
  });

  it("says what's wrong, line by line, as the spreadsheet numbers them", () => {
    const csv = "product_slug,options,price,was_price,stock,status\nClassic Tee,size,abc,,-1,live\n\nok-tee,size=M,500,400,1,ACTIVE\n";
    expect(readCatalogCsv(csv).errors).toEqual([
      { line: 2, message: expect.stringMatching(/^product_slug use lowercase.*; options must look like colour=Black;size=M.*; status must be ACTIVE, DRAFT or ARCHIVED; price must be in rupees.*; stock must be a whole number/) },
      { line: 4, message: "was_price must be higher than the price (or empty)" },
    ]);
  });

  it("checks the header: unknown, repeated and missing columns", () => {
    expect(readCatalogCsv("product_slug,options,colour\nx,,1").errors[0]?.message).toMatch(/^Unknown column "colour"\. The columns are: product_slug/);
    expect(readCatalogCsv("product_slug,options,stock,stock\nx,,1,1").errors[0]?.message).toBe('The column "stock" is there twice.');
    expect(readCatalogCsv("product_slug,stock\nx,1").errors[0]?.message).toMatch(/needs a "options" column/);
    expect(readCatalogCsv("product_slug,options\n").errors[0]?.message).toBe("The file has no rows under its header.");
  });
});
