import { describe, expect, it } from "vitest";
import { buildCreditNoteLines, type CreditNoteLine } from "./credit-notes.js";
import { buildInvoiceLines } from "./invoices.js";

// The invoice from the e2e tests: 2 tees (₹499 each, 5% GST), ₹49 delivery, to another state
const invoice = {
  interState: true,
  ...buildInvoiceLines({
    items: [{ description: "Tee", hsn: "6109", quantity: 2, unitPrice: 49900, lineTotal: 99800, gstRate: 5 }],
    discount: 0,
    shippingFee: 4900,
    codFee: 0,
    interState: true,
  }),
};
const sumOf = (notes: Array<{ lines: CreditNoteLine[] }>, i: number, key: keyof CreditNoteLine) =>
  notes.reduce((s, n) => s + (n.lines[i]![key] as number), 0);

describe("credit notes", () => {
  it("a full refund takes back exactly what the invoice charged, line by line", () => {
    const note = buildCreditNoteLines({ invoice, earlier: [], amount: invoice.totals.total });
    expect(note.lines.map((l) => [l.hsn, l.taxable, l.igst, l.total])).toEqual(invoice.lines.map((l) => [l.hsn, l.taxable, l.igst, l.total]));
    expect(note.totals).toEqual({ taxable: invoice.totals.taxable, cgst: 0, sgst: 0, igst: invoice.totals.igst, total: invoice.totals.total });
  });

  it("a partial refund is shared between the lines by what they have left", () => {
    const note = buildCreditNoteLines({ invoice, earlier: [], amount: 20000 });
    // ₹998 : ₹49 → ₹190.64 : ₹9.36
    expect(note.lines.map((l) => l.total)).toEqual([19064, 936]);
    expect(note.lines[0]).toMatchObject({ igst: 908, taxable: 18156 });   // 5% inside ₹190.64
    expect(note.totals.total).toBe(20000);
  });

  it("partial refunds that add up to the whole order take back exactly the invoice's tax", () => {
    const notes: Array<{ lines: CreditNoteLine[] }> = [];
    for (const amount of [33333, 33333, 1, 38033]) {
      notes.push(buildCreditNoteLines({ invoice, earlier: notes, amount }));
    }
    invoice.lines.forEach((line, i) => {
      expect(sumOf(notes, i, "total")).toBe(line.total);
      expect(sumOf(notes, i, "igst")).toBe(line.igst);
      expect(sumOf(notes, i, "taxable")).toBe(line.taxable);
    });
  });

  it("within the state: CGST and SGST, and never more than the invoice has left", () => {
    const local = { interState: false, ...buildInvoiceLines({ items: [{ description: "Tee", hsn: "6109", quantity: 1, unitPrice: 49900, lineTotal: 49900, gstRate: 5 }], discount: 0, shippingFee: 0, codFee: 0, interState: false }) };
    const first = buildCreditNoteLines({ invoice: local, earlier: [], amount: 10000 });
    expect(first.lines[0]).toMatchObject({ cgst: 238, sgst: 238, igst: 0 });
    expect(() => buildCreditNoteLines({ invoice: local, earlier: [first], amount: 39901 })).toThrow(/more than the 39900/);
    expect(() => buildCreditNoteLines({ invoice: local, earlier: [], amount: 0 })).toThrow(/positive amount/);
  });
});
