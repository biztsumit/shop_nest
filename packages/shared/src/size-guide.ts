import { z } from "zod";

// SIZE GUIDES: a chart per category ("T-shirts": Size | Chest (in) | Length (in) ...), shown on
// the product page. A category without one uses its parent's, so one chart on "Clothing" can
// cover every category under it. Products add a FIT NOTE of their own ("Runs small: we suggest a
// size up").

const cell = z.string().trim().max(30, "must be at most 30 characters");

export const sizeGuideSchema = z
  .object({
    // The first column names the size ("Size"); the rest are measurements, units in the name
    columns: z.array(cell.min(1, "can't be empty")).min(2, "needs a size column and at least one measurement").max(8, "can have at most 8 columns"),
    rows: z.array(z.array(cell)).min(1, "needs at least one size").max(30, "can have at most 30 sizes"),
    // How to measure, or anything else worth knowing
    note: z.string().trim().max(300).default(""),
  })
  .refine((g) => g.rows.every((r) => r.length === g.columns.length), { path: ["rows"], message: "every size needs a value in every column" })
  .refine((g) => g.rows.every((r) => r[0] !== ""), { path: ["rows"], message: "every row needs a size in the first column" });
export type SizeGuide = z.infer<typeof sizeGuideSchema>;

export const fitNoteSchema = z.string().trim().max(200, "must be at most 200 characters");

// The admin writes a chart as text, one line per row, cells separated by "|":
//   Size | Chest (in) | Length (in)
//   S    | 36         | 27
//   M    | 38         | 28
// The first line names the columns. Blank lines are skipped.
export const SIZE_GUIDE_SEPARATOR = "|";

export const parseSizeGuideText = (text: string, note = ""): SizeGuide | null => {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  if (lines.length === 0) return null;
  const cells = lines.map((l) => l.split(SIZE_GUIDE_SEPARATOR).map((c) => c.trim()));
  return { columns: cells[0]!, rows: cells.slice(1), note: note.trim() };
};

export const sizeGuideText = (guide: SizeGuide | null): string =>
  guide ? [guide.columns, ...guide.rows].map((r) => r.join(` ${SIZE_GUIDE_SEPARATOR} `)).join("\n") : "";
