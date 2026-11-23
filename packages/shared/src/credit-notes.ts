import { z } from "zod";
import { allocate, invoiceSchema, taxOf, type Invoice } from "./invoices.js";

// CREDIT NOTES. When money goes back to the shopper for an order that has a GST invoice, the
// invoice itself is never changed (it's a tax record): a credit note is issued instead, saying
// how much of that invoice is taken back, and how much of that was tax. The shop then pays that
// much less GST.
//
// A refund can be partial (₹200 of a ₹1,047 order), so the amount is shared between the
// invoice's lines in proportion to what each line still has left after earlier credit notes.
// When a line is credited in full, its tax is exactly what's left of the invoice's tax for it:
// however many partial refunds there were, the credit notes never add up to more (or less) tax
// than the invoice charged.

// One line of the invoice, and how much of it this credit note takes back. Every line of the
// invoice is here, in the same order (0 for a line this credit note doesn't touch), so the
// lines of all of an order's credit notes can be added up against the invoice's.
export const creditNoteLineSchema = z.object({
  description: z.string(),
  hsn: z.string(),
  rate: z.number(),
  taxable: z.number().int(),
  cgst: z.number().int(),
  sgst: z.number().int(),
  igst: z.number().int(),
  total: z.number().int(),
});
export type CreditNoteLine = z.infer<typeof creditNoteLineSchema>;

export const creditNoteTotalsSchema = z.object({
  taxable: z.number().int(),
  cgst: z.number().int(),
  sgst: z.number().int(),
  igst: z.number().int(),
  total: z.number().int(),
});
export type CreditNoteTotals = z.infer<typeof creditNoteTotalsSchema>;

// The lines of a credit note for `amount` (paise) against `invoice`, after the order's
// `earlier` credit notes. Throws if that's more than the invoice has left.
export const buildCreditNoteLines = (input: {
  invoice: Pick<Invoice, "lines" | "interState">;
  earlier: Array<{ lines: CreditNoteLine[] }>;
  amount: number;
}): { lines: CreditNoteLine[]; totals: CreditNoteTotals } => {
  const { invoice, earlier, amount } = input;
  const before = (i: number, key: "taxable" | "cgst" | "sgst" | "igst" | "total") =>
    earlier.reduce((sum, note) => sum + (note.lines[i]?.[key] ?? 0), 0);
  const left = invoice.lines.map((line, i) => line.total - before(i, "total"));
  const leftInAll = left.reduce((a, b) => a + b, 0);
  if (!Number.isInteger(amount) || amount <= 0) throw new Error(`A credit note needs a positive amount in paise, not ${amount}`);
  if (amount > leftInAll) throw new Error(`A credit note of ${amount} paise is more than the ${leftInAll} the invoice has left`);

  const shares = allocate(amount, left);
  const lines = invoice.lines.map((line, i): CreditNoteLine => {
    const total = shares[i]!;
    const base = { description: line.description, hsn: line.hsn, rate: line.rate, total };
    if (total === 0) return { ...base, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    if (total === left[i]) {
      // The last of this line: whatever tax the earlier credit notes didn't take back
      return { ...base, taxable: line.taxable - before(i, "taxable"), cgst: line.cgst - before(i, "cgst"), sgst: line.sgst - before(i, "sgst"), igst: line.igst - before(i, "igst") };
    }
    return { ...base, ...taxOf(total, line.rate, invoice.interState) };
  });
  const sum = (key: "taxable" | "cgst" | "sgst" | "igst" | "total") => lines.reduce((s, l) => s + l[key], 0);
  return { lines, totals: { taxable: sum("taxable"), cgst: sum("cgst"), sgst: sum("sgst"), igst: sum("igst"), total: sum("total") } };
};

// The credit note as issued: saved once and never changed, like the invoice. Seller, buyer and
// place of supply are the invoice's (it corrects that invoice).
export const creditNoteSchema = z.object({
  number: z.string(),                // "CN2627-000001"
  issuedAt: z.string(),
  reason: z.string(),
  invoice: z.object({ number: z.string(), issuedAt: z.string() }),
  orderNumber: z.string(),
  paymentMethod: invoiceSchema.shape.paymentMethod,
  // Cash on delivery: how the shop paid the money back (a UPI or bank reference)
  refundReference: z.string().nullable(),
  // Paise of the refund that went to the shopper's store credit (notes issued before store
  // credit existed don't have it: 0)
  refundStoreCredit: z.number().int().default(0),
  seller: invoiceSchema.shape.seller,
  buyer: invoiceSchema.shape.buyer,
  interState: z.boolean(),
  lines: z.array(creditNoteLineSchema),
  totals: creditNoteTotalsSchema,
  amountInWords: z.string(),
});
export type CreditNote = z.infer<typeof creditNoteSchema>;

// What the order pages list: one row per credit note, with its PDF to download
export const creditNoteSummarySchema = z.object({
  number: z.string(),
  amount: z.number().int(),
  issuedAt: z.string(),
});
export type CreditNoteSummary = z.infer<typeof creditNoteSummarySchema>;

// "CN2627-000001" (the same shape as invoice numbers: invoiceNumber builds both)
export const creditNoteNumberSchema = z.string().regex(/^[A-Z]{1,4}\d{4}-\d{6}$/, "must be a credit note number like CN2627-000001");
