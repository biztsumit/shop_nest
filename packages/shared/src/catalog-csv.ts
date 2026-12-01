import { z } from "zod";
import { productStatusSchema, slugSchema, variantOptionsSchema, type ProductStatus } from "./catalog.js";
import { gstRateSchema, hsnCodeSchema } from "./invoices.js";
import { parseRupees } from "./money.js";

// PRODUCTS AND STOCK AS A SPREADSHEET: one row per variant, exported by the admin, edited in
// Excel or Google Sheets, imported back. Also how a whole new range is added in one go.

// The columns, in the order the export writes them. An import may leave any of them out
// (except product_slug and options, which say WHICH variant a row is): what isn't there is
// left as it is.
export const CATALOG_CSV_COLUMNS = [
  "product_slug", "product_name", "status", "category", "hsn_code", "gst_rate",
  "options", "sku", "price", "was_price", "stock", "low_stock_at",
] as const;
export type CatalogCsvColumn = (typeof CATALOG_CSV_COLUMNS)[number];

export const CATALOG_IMPORT_MAX_ROWS = 5000;
export const CATALOG_IMPORT_MAX_BYTES = 2_000_000;

// What an empty cell means. A column that can't be blank (a name, a price, the stock): "keep what's
// there" (a new product gets the default). One that can (category, SKU, HSN code, 'was' price): none.
const KEEP_WHEN_EMPTY: ReadonlySet<CatalogCsvColumn> = new Set(["product_name", "status", "gst_rate", "price", "stock", "low_stock_at"]);

// One row of an import, checked. A field that's undefined wasn't given (no column, or an empty
// cell that means "keep"); null means "none" (no category, no SKU, no 'was' price).
export type CatalogImportRow = {
  line: number;   // as a spreadsheet numbers it: the header is line 1
  slug: string;
  options: Record<string, string>;
  name?: string;
  status?: ProductStatus;
  category?: string | null;   // a category's slug
  hsnCode?: string;
  gstRate?: number;
  sku?: string | null;
  price?: number;              // paise
  wasPrice?: number | null;    // paise
  stock?: number;
  lowStockAt?: number;
};

export type CatalogImportError = { line: number; message: string };

// POST /api/admin/products/import?apply=true, with the file as the body (Content-Type: text/csv).
// Without apply, nothing is saved: the answer says what WOULD happen (a preview).
export const catalogImportQuerySchema = z.object({
  apply: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
});

export type CatalogImportQuery = z.infer<typeof catalogImportQuerySchema>;

export const catalogImportResultSchema = z.object({
  // false: a preview, or the file has errors (then nothing at all is saved)
  applied: z.boolean(),
  errors: z.array(z.object({ line: z.number().int(), message: z.string() })),
  productsCreated: z.number().int(),
  productsUpdated: z.number().int(),
  variantsCreated: z.number().int(),
  variantsUpdated: z.number().int(),
  unchanged: z.number().int(),   // rows that match the shop already
  // What each row that changes something does: "price ₹499 → ₹449", "stock 3 → 40"
  changes: z.array(z.object({
    line: z.number().int(),
    product: z.string(),
    variant: z.string(),
    action: z.enum(["create", "update"]),
    what: z.array(z.string()),
  })),
});
export type CatalogImportResult = z.infer<typeof catalogImportResultSchema>;

// A CSV file → rows of cells (RFC 4180: "quoted, cells", "" for a quote inside, line breaks
// inside quotes; \r\n or \n). The BOM Excel puts at the start is dropped. Blank lines are kept
// (as [""]) so line numbers match the spreadsheet's.
export const parseCsv = (text: string): { rows: string[][] } | { error: string } => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const input = text.replace(/^﻿/, "");
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && input[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (quoted) return { error: "A quoted cell is never closed: check for a stray \" in the file." };
  if (cell !== "" || row.length > 0) { row.push(cell); rows.push(row); }
  return { rows };
};

// What a cell says. The export (like every CSV this shop writes) puts a ' before text starting
// with = + - @ so spreadsheets don't run it as a formula: taken off again here.
const cellText = (raw: string): string => raw.replace(/^'(?=[=+\-@\t\r])/, "").trim();

// "colour=Black;size=M" (the export's way of writing options; "" = a product with one variant)
export const parseOptionsCell = (text: string): Record<string, string> | null => {
  const options: Record<string, string> = {};
  for (const part of text.split(";")) {
    if (!part.trim()) continue;
    const at = part.indexOf("=");
    if (at < 1) return null;
    const name = part.slice(0, at).trim().toLowerCase();
    if (name in options) return null;
    options[name] = part.slice(at + 1).trim();
  }
  return options;
};

const firstIssue = (result: { success: boolean; error?: z.ZodError }) => result.error?.issues[0]?.message ?? "isn't valid";

// The file → checked rows, or what's wrong with it, line by line. Only the cells' own rules
// are checked here; whether a product exists, or a SKU is taken, is the API's part.
export const readCatalogCsv = (text: string): { rows: CatalogImportRow[]; errors: CatalogImportError[] } => {
  const parsed = parseCsv(text);
  if ("error" in parsed) return { rows: [], errors: [{ line: 1, message: parsed.error }] };
  const [header = [], ...lines] = parsed.rows;
  const names = header.map((h) => cellText(h).toLowerCase());
  const errors: CatalogImportError[] = [];

  const unknown = names.filter((n) => !(CATALOG_CSV_COLUMNS as readonly string[]).includes(n));
  if (unknown.length > 0) errors.push({ line: 1, message: `Unknown column ${unknown.map((n) => `"${n}"`).join(", ")}. The columns are: ${CATALOG_CSV_COLUMNS.join(", ")}.` });
  const twice = names.filter((n, i) => names.indexOf(n) !== i);
  if (twice.length > 0) errors.push({ line: 1, message: `The column "${twice[0]}" is there twice.` });
  for (const required of ["product_slug", "options"] as const) {
    if (!names.includes(required)) errors.push({ line: 1, message: `The file needs a "${required}" column: it says which variant each row is.` });
  }
  if (errors.length > 0) return { rows: [], errors };

  const data = lines.map((cells, i) => ({ cells, line: i + 2 })).filter(({ cells }) => cells.some((c) => c.trim() !== ""));
  if (data.length === 0) return { rows: [], errors: [{ line: 1, message: "The file has no rows under its header." }] };
  if (data.length > CATALOG_IMPORT_MAX_ROWS) {
    return { rows: [], errors: [{ line: 1, message: `The file has ${data.length} rows; import at most ${CATALOG_IMPORT_MAX_ROWS} at a time.` }] };
  }

  const rows: CatalogImportRow[] = [];
  for (const { cells, line } of data) {
    const has = (column: CatalogCsvColumn) => names.includes(column);
    const get = (column: CatalogCsvColumn) => cellText(cells[names.indexOf(column)] ?? "");
    const problems: string[] = [];
    const check = <T>(column: CatalogCsvColumn, read: (text: string) => { value: T } | { problem: string }): T | undefined => {
      if (!has(column) || (get(column) === "" && KEEP_WHEN_EMPTY.has(column))) return undefined;
      const result = read(get(column));
      if ("problem" in result) {
        problems.push(`${column} ${result.problem}`);
        return undefined;
      }
      return result.value;
    };
    const required = <T>(text: string, parse: (text: string) => T | null, problem: string) => {
      if (!text) return { problem: "is empty" };
      const value = parse(text);
      return value === null ? { problem } : { value };
    };
    const bySchema = <T>(schema: z.ZodType<T>) => (text: string) => {
      const r = schema.safeParse(text);
      return r.success ? { value: r.data } : { problem: firstIssue(r) };
    };
    const count = (text: string) => required(text, (t) => (/^\d+$/.test(t) ? Number(t) : null), "must be a whole number, like 12");

    const slug = check("product_slug", bySchema(slugSchema));
    const options = check("options", (text) => {
      const value = parseOptionsCell(text);
      if (!value) return { problem: "must look like colour=Black;size=M (name=value, separated by ;)" };
      const r = variantOptionsSchema.safeParse(value);
      return r.success ? { value: r.data } : { problem: firstIssue(r) };
    });
    const row: CatalogImportRow = {
      line,
      slug: slug ?? "",
      options: options ?? {},
      name: check("product_name", (t) => (!t ? { problem: "is empty" } : t.length > 200 ? { problem: "must be at most 200 characters" } : { value: t })),
      status: check("status", (t) => {
        const r = productStatusSchema.safeParse(t.toUpperCase());
        return r.success ? { value: r.data } : { problem: "must be ACTIVE, DRAFT or ARCHIVED" };
      }),
      category: check("category", (t) => (t ? bySchema(slugSchema)(t.toLowerCase()) : { value: null })),
      hsnCode: check("hsn_code", bySchema(hsnCodeSchema)),
      gstRate: check("gst_rate", (t) => {
        const r = gstRateSchema.safeParse(Number(t.replace(/%$/, "")));
        return t && r.success ? { value: r.data } : { problem: t ? firstIssue(r) : "is empty" };
      }),
      sku: check("sku", (t) => (!t ? { value: null } : /^[A-Za-z0-9._-]{1,64}$/.test(t) ? { value: t } : { problem: "may use letters, digits and . _ - (up to 64)" })),
      price: check("price", (t) => required(t, parseRupees, "must be in rupees, like 499 or 1299.50")),
      wasPrice: check("was_price", (t) => (t ? required(t, parseRupees, "must be in rupees, like 999 or empty") : { value: null })),
      stock: check("stock", count),
      lowStockAt: check("low_stock_at", (t) => required(t, (v) => (/^\d+$/.test(v) && Number(v) <= 100_000 ? Number(v) : null), "must be a whole number from 0 to 100000")),
    };
    if (row.price !== undefined && row.price > 1_000_000_000_00) problems.push("price is too high");
    if (row.price !== undefined && row.wasPrice != null && row.wasPrice <= row.price) problems.push("was_price must be higher than the price (or empty)");
    if (problems.length > 0) errors.push({ line, message: problems.join("; ") });
    else rows.push(row);
  }
  return { rows, errors };
};
