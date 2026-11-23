import { z } from "zod";

// STORE CREDIT: money the shop owes a shopper, kept in the shop. A refund can go there instead
// of back to the card or UPI it came from: it arrives at once (a refund to a card takes days),
// and the shopper spends it at checkout. Every change is a line in their store credit history
// (append-only), and the balance can never go below zero.

// Where a refund goes. ORIGINAL: back the way it was paid (Razorpay; cash on delivery: paid back
// by the shop, with a reference). STORE_CREDIT: to the shopper's store credit.
export const refundToSchema = z.enum(["ORIGINAL", "STORE_CREDIT"]);
export type RefundTo = z.infer<typeof refundToSchema>;

export const REFUND_TO_WORDS: Record<RefundTo, string> = {
  ORIGINAL: "Back to the original payment",
  STORE_CREDIT: "Store credit",
};

// How a refund of `amount` is split. Money that came from store credit can only go back to store
// credit, so "the original payment" takes what it can (`originalRemaining`: what's left of the
// online payment, or of the cash paid on delivery) and the rest goes to store credit.
export const splitRefund = (amount: number, to: RefundTo, originalRemaining: number): { original: number; storeCredit: number } => {
  const original = to === "STORE_CREDIT" ? 0 : Math.min(amount, Math.max(0, originalRemaining));
  return { original, storeCredit: amount - original };
};

// What a store credit line is for
export const storeCreditKindSchema = z.enum([
  "REFUND",          // a refund (or the store-credit part of one)
  "ORDER_PAYMENT",   // spent on an order
  "ORDER_RELEASED",  // given back: the order it was spent on expired or was cancelled unpaid
]);
export type StoreCreditKind = z.infer<typeof storeCreditKindSchema>;

export const STORE_CREDIT_KIND_WORDS: Record<StoreCreditKind, string> = {
  REFUND: "Refund",
  ORDER_PAYMENT: "Spent on an order",
  ORDER_RELEASED: "Back from an unpaid order",
};

export const storeCreditEntrySchema = z.object({
  amount: z.number().int(),          // paise: + added, − spent
  balanceAfter: z.number().int(),
  kind: storeCreditKindSchema,
  orderNumber: z.string().nullable(),
  createdAt: z.string(),
});

// GET /api/store-credit: the balance, and the latest changes (newest first)
export const storeCreditSchema = z.object({
  balance: z.number().int(),
  entries: z.array(storeCreditEntrySchema),
});

export type StoreCreditEntry = z.infer<typeof storeCreditEntrySchema>;
export type StoreCredit = z.infer<typeof storeCreditSchema>;
