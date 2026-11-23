import { z } from "zod";
import { allocate } from "./invoices.js";
import { shipmentSchema } from "./shipping.js";
import { refundToSchema } from "./store-credit.js";

// RETURNS. A shopper sends items back from a delivered order, within RETURN_WINDOW_DAYS of
// delivery, and gets back what they paid for them. The steps:
//   REQUESTED  the shopper asked (they can still cancel)
//   APPROVED   the shop agreed; the return pickup is booked with the courier
//   RECEIVED   the parcel is back at the shop; the items are back on sale
//   REFUNDED   the money is on its way back (with a credit note, if the order was invoiced)
// or REJECTED (with the shop's reason) or CANCELLED (by the shopper, before approval).

export const RETURN_WINDOW_DAYS = 7;

// The last moment a return can be asked for, or null if the order wasn't delivered
export const returnableUntil = (deliveredAt: string | Date | null): Date | null =>
  deliveredAt ? new Date(new Date(deliveredAt).getTime() + RETURN_WINDOW_DAYS * 24 * 60 * 60 * 1000) : null;

export const RETURN_REASONS = {
  WRONG_SIZE: "Doesn't fit",
  DAMAGED: "Arrived damaged or faulty",
  NOT_AS_DESCRIBED: "Not as described or pictured",
  WRONG_ITEM: "Wrong item sent",
  CHANGED_MIND: "Changed my mind",
  OTHER: "Something else",
} as const;
export const returnReasonSchema = z.enum(Object.keys(RETURN_REASONS) as [keyof typeof RETURN_REASONS, ...Array<keyof typeof RETURN_REASONS>]);
export type ReturnReason = z.infer<typeof returnReasonSchema>;

export const returnStatusSchema = z.enum(["REQUESTED", "APPROVED", "RECEIVED", "REFUNDED", "REJECTED", "CANCELLED"]);
export type ReturnStatus = z.infer<typeof returnStatusSchema>;
// Still going: an order has at most one of these at a time
export const OPEN_RETURN_STATUSES = ["REQUESTED", "APPROVED", "RECEIVED"] as const satisfies readonly ReturnStatus[];

// "RT000001", like order numbers
export const returnNumberSchema = z.string().regex(/^RT\d{6,}$/, "must be a return number like RT000001");

// ---------- Requests ----------

// POST /api/orders/:number/returns
export const createReturnSchema = z.object({
  items: z
    .array(z.object({ orderItemId: z.uuid(), quantity: z.number().int().min(1).max(99) }))
    .min(1, "choose at least one item to send back")
    .max(50)
    .refine((items) => new Set(items.map((i) => i.orderItemId)).size === items.length, "lists an item twice"),
  reason: returnReasonSchema,
  // What happened, in the shopper's words (required for "something else")
  note: z.string().trim().max(500).default(""),
  // Where the refund goes: back the way it was paid, or to store credit (at once)
  refundTo: refundToSchema.default("ORIGINAL"),
}).refine((r) => r.reason !== "OTHER" || r.note.length > 0, { path: ["note"], message: "tell us what's wrong" });
export type CreateReturn = z.input<typeof createReturnSchema>;

// POST /api/admin/returns/:number/reject
export const rejectReturnSchema = z.object({ reason: z.string().trim().min(3).max(300) });
export type RejectReturn = z.infer<typeof rejectReturnSchema>;

// POST /api/admin/returns/:number/refund. Cash on delivery: how the shop paid it back.
export const refundReturnSchema = z.preprocess((body) => body ?? {}, z.object({ reference: z.string().trim().min(3).max(100).optional() }));
export type RefundReturn = z.infer<typeof refundReturnSchema>;

// ---------- Views ----------

export const returnItemSchema = z.object({
  orderItemId: z.uuid(),
  productName: z.string(),
  options: z.record(z.string(), z.string()),
  quantity: z.number().int(),
  amount: z.number().int(),          // paise: what comes back for these
});

export const returnSchema = z.object({
  number: z.string(),
  status: returnStatusSchema,
  reason: returnReasonSchema,
  note: z.string(),
  items: z.array(returnItemSchema),
  refundAmount: z.number().int(),    // paise: the items' amounts added up
  refundTo: refundToSchema,
  rejectionReason: z.string().nullable(),
  // The courier coming to collect it (null until booked, and for returns handled by hand)
  pickup: shipmentSchema.nullable(),
  createdAt: z.string(),
  approvedAt: z.string().nullable(),
  receivedAt: z.string().nullable(),
  refundedAt: z.string().nullable(),
  closedAt: z.string().nullable(),   // rejected or cancelled
});
export type Return = z.infer<typeof returnSchema>;

// One row in the admin's list of returns
export const adminReturnSummarySchema = z.object({
  number: z.string(),
  status: returnStatusSchema,
  orderNumber: z.string(),
  customer: z.object({ name: z.string(), email: z.string() }),
  reason: returnReasonSchema,
  itemCount: z.number().int(),
  refundAmount: z.number().int(),
  createdAt: z.string(),
});
export type AdminReturnSummary = z.infer<typeof adminReturnSummarySchema>;
// GET /api/admin/returns
export const adminReturnListSchema = z.array(adminReturnSummarySchema);

export const adminReturnListQuerySchema = z.object({
  // "open" = still needs something from the shop (requested, approved, received)
  status: z.union([z.literal("open"), returnStatusSchema]).default("open"),
});
export type AdminReturnListQuery = z.infer<typeof adminReturnListQuerySchema>;

// ---------- The money ----------

// What comes back for `requested` units of an order's items: what was PAID for them, so the
// coupon's share comes off (shared between items in proportion to their prices, like on the
// invoice). Delivery and the cash-on-delivery fee aren't refunded. When the last units of a line
// come back, its amount is whatever earlier returns didn't take, so every paisa paid for a line
// is refunded exactly once.
export const returnAmounts = (input: {
  items: Array<{ id: string; lineTotal: number; quantity: number }>;
  discount: number;
  earlier: Array<{ orderItemId: string; quantity: number; amount: number }>;
  requested: Array<{ orderItemId: string; quantity: number }>;
}): Array<{ orderItemId: string; quantity: number; amount: number }> => {
  const shares = allocate(input.discount, input.items.map((i) => i.lineTotal));
  return input.requested.map((r) => {
    const index = input.items.findIndex((i) => i.id === r.orderItemId);
    if (index < 0) throw new Error(`No item ${r.orderItemId} in this order`);
    const item = input.items[index]!;
    const paid = item.lineTotal - shares[index]!;
    const before = input.earlier.filter((e) => e.orderItemId === r.orderItemId);
    const quantityBefore = before.reduce((s, e) => s + e.quantity, 0);
    const amountBefore = before.reduce((s, e) => s + e.amount, 0);
    if (quantityBefore + r.quantity > item.quantity) throw new Error(`Only ${item.quantity - quantityBefore} of item ${r.orderItemId} can still be returned`);
    const amount = quantityBefore + r.quantity === item.quantity ? paid - amountBefore : Math.floor((paid * r.quantity) / item.quantity);
    return { orderItemId: r.orderItemId, quantity: r.quantity, amount };
  });
};
