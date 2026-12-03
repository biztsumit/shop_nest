import { z } from "zod";
import { orderStatusSchema } from "./orders.js";

// GET /api/admin/reports/sales (and /orders.csv), for either
//   ?days=30                        the last 7, 30 or 90 days, today included (30 if not given)
//   ?from=2026-11-01&to=2026-11-30  exact days, India time, both included
export const REPORT_RANGES = [7, 30, 90] as const;
export const MAX_REPORT_DAYS = 366;
export type ReportRange = { days: number } | { from: string; to: string };

const DAY_MS = 24 * 60 * 60 * 1000;
// Today's date in India ("2026-12-02"): one time zone, UTC+05:30, no daylight saving
export const todayInIndia = (now = new Date()): string => new Date(now.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
// Days from `from` to `to`, both included: 2026-11-01 to 2026-11-30 is 30
export const daysInRange = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;

const reportDay = z.iso.date("must be a date like 2026-11-01");

export const reportQuerySchema = z
  .object({
    days: z.coerce
      .number()
      .refine((d) => (REPORT_RANGES as readonly number[]).includes(d), "must be 7, 30 or 90")
      .optional(),
    from: reportDay.optional(),
    to: reportDay.optional(),
  })
  .superRefine((q, ctx) => {
    if (q.from === undefined && q.to === undefined) return;
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (q.days !== undefined) return issue("days", "give either days, or from and to, not both");
    if (q.from === undefined) return issue("from", "is required with to");
    if (q.to === undefined) return issue("to", "is required with from");
    // Zod still runs this when a date was already refused ("1 Nov"): one message is enough
    if (!reportDay.safeParse(q.from).success || !reportDay.safeParse(q.to).success) return;
    // A period that isn't over yet would be compared with a whole one before it: misleading
    if (q.to > todayInIndia()) return issue("to", `can't be after today (${todayInIndia()} in India)`);
    if (q.from > q.to) return issue("to", "must be on or after from");
    if (daysInRange(q.from, q.to) > MAX_REPORT_DAYS) issue("to", `must be at most ${MAX_REPORT_DAYS} days after from`);
  })
  .transform((q): ReportRange => (q.from && q.to ? { from: q.from, to: q.to } : { days: q.days ?? 30 }));

// The headline numbers for a period. Money in paise.
//   revenue: the totals of orders PAID in the period (including ones refunded later)
//   refunds: money given back in the period
//   net:     revenue − refunds
export const salesTotalsSchema = z.object({
  revenue: z.number().int(),
  refunds: z.number().int(),
  net: z.number().int(),
  orders: z.number().int(),
  averageOrder: z.number().int(),   // revenue ÷ orders (0 when there are none)
  units: z.number().int(),          // items sold
  newCustomers: z.number().int(),
});

export const salesReportSchema = z.object({
  days: z.number().int(),
  from: z.string(),                 // first day, "2026-10-01" (India time)
  to: z.string(),                   // last day, inclusive
  totals: salesTotalsSchema,
  previous: salesTotalsSchema,      // the same number of days just before, for comparison
  daily: z.array(z.object({ day: z.string(), net: z.number().int(), orders: z.number().int() })),
  topProducts: z.array(z.object({ name: z.string(), slug: z.string(), units: z.number().int(), revenue: z.number().int() })),
  ordersByStatus: z.array(z.object({ status: orderStatusSchema, count: z.number().int() })),   // all orders, right now
  // On-sale variants at or under their own low-stock number (fewest left first)
  lowStock: z.array(z.object({ productId: z.uuid(), productName: z.string(), slug: z.string(), options: z.record(z.string(), z.string()), stock: z.number().int(), lowStockAt: z.number().int() })),
  lowStockCount: z.number().int(),   // all of them (the list shows the first 20)
});

// Change from one period to the next, in percent. null when there's nothing to compare with.
export const percentChange = (now: number, before: number): number | null =>
  before === 0 ? null : Math.round(((now - before) / before) * 1000) / 10;

export type ReportQuery = z.output<typeof reportQuerySchema>;
export type SalesTotals = z.infer<typeof salesTotalsSchema>;
export type SalesReport = z.infer<typeof salesReportSchema>;
