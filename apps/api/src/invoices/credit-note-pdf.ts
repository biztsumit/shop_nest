import type { CreditNote } from '@shop/shared';
import PDFDocument from 'pdfkit';
import { date, INK, LINE, money, MUTED } from './invoice-pdf.js';

// Where the money went: back the way it was paid, to store credit, or some of each
const refundedHow = (note: CreditNote): string => {
  const original = note.paymentMethod === 'COD' ? `By the shop${note.refundReference ? `, ref. ${note.refundReference}` : ''}` : 'To the original payment';
  if (note.refundStoreCredit === 0) return original;
  if (note.refundStoreCredit >= note.totals.total) return 'To store credit';
  return `${original}; Rs. ${money(note.refundStoreCredit)} to store credit`;
};

// Draws an issued credit note as an A4 PDF, laid out like the invoice it corrects. Pure: the
// same credit note always gives the same page. Lines the refund didn't touch are left out.
export const renderCreditNotePdf = (note: CreditNote): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `Credit note ${note.number}`, Author: note.seller.legalName } });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = 40;
    const width = doc.page.width - 80;
    const right = left + width;

    // ---------- Heading: seller on the left, credit note details on the right ----------
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(16).text('CREDIT NOTE', left, 40, { width, align: 'right' });
    doc.font('Helvetica-Bold').fontSize(12).text(note.seller.legalName, left, 40, { width: width / 2 });
    doc.font('Helvetica').fontSize(9).fillColor(MUTED)
      .text(note.seller.address, { width: width / 2 })
      .text(`GSTIN: ${note.seller.gstin}`)
      .text(`State: ${note.seller.state} (${note.seller.stateCode})`);

    const details: Array<[string, string]> = [
      ['Credit note number', note.number],
      ['Credit note date', date(note.issuedAt)],
      ['Against invoice', `${note.invoice.number} of ${date(note.invoice.issuedAt)}`],
      ['Order', note.orderNumber],
      ['Place of supply', `${note.buyer.state} (${note.buyer.stateCode})`],
      ['Refunded', refundedHow(note)],
    ];
    let y = 64;
    for (const [label, value] of details) {
      doc.fontSize(9).fillColor(MUTED).text(label, left + width / 2, y, { width: width / 4 });
      doc.fillColor(INK).text(value, left + (width * 3) / 4, y, { width: width / 4, align: 'right' });
      y = Math.max(y + 13, doc.y);
    }

    // ---------- Buyer, and why ----------
    y = Math.max(y, doc.y) + 14;
    doc.moveTo(left, y).lineTo(right, y).strokeColor(LINE).stroke();
    y += 10;
    doc.font('Helvetica-Bold').fontSize(9).fillColor(MUTED).text('ISSUED TO', left, y);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text(note.buyer.name, left, y + 13);
    if (note.buyer.gstin) doc.font('Helvetica-Bold').fontSize(9).text(`GSTIN: ${note.buyer.gstin}`);
    doc.font('Helvetica').fontSize(9).text([...note.buyer.address, `${note.buyer.state} (state code ${note.buyer.stateCode})`].join('\n'));
    doc.moveDown(0.6).font('Helvetica-Bold').fillColor(MUTED).text('REASON', { continued: true }).font('Helvetica').fillColor(INK).text(`  ${note.reason}`);
    y = doc.y + 16;

    // ---------- The lines ----------
    type Line = CreditNote['lines'][number];
    type Column = { title: string; width: number; align: 'left' | 'right'; value: (l: Line, i: number) => string };
    const taxColumns: Column[] = note.interState
      ? [{ title: 'IGST', width: 100, align: 'right', value: (l) => money(l.igst) }]
      : [
          { title: 'CGST', width: 50, align: 'right', value: (l) => money(l.cgst) },
          { title: 'SGST', width: 50, align: 'right', value: (l) => money(l.sgst) },
        ];
    const columns: Column[] = [
      { title: '#', width: 18, align: 'left', value: (_, i) => String(i + 1) },
      { title: 'Description (as invoiced)', width: 185, align: 'left', value: (l) => l.description },
      { title: 'HSN/SAC', width: 52, align: 'left', value: (l) => l.hsn || '-' },
      { title: 'Taxable', width: 70, align: 'right', value: (l) => money(l.taxable) },
      { title: 'GST %', width: 40, align: 'right', value: (l) => `${l.rate}%` },
      ...taxColumns,
      { title: 'Amount', width: 0, align: 'right', value: (l) => money(l.total) },
    ];
    columns.at(-1)!.width = width - columns.reduce((sum, c) => sum + c.width, 0);

    const row = (cells: string[], top: number, bold = false): number => {
      let x = left;
      let bottom = top;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(INK);
      cells.forEach((cell, i) => {
        const c = columns[i]!;
        doc.text(cell, x + 2, top, { width: c.width - 4, align: c.align });
        bottom = Math.max(bottom, doc.y);
        x += c.width;
      });
      return bottom;
    };

    doc.rect(left, y - 4, width, 18).fill('#f2f2f2');
    y = row(columns.map((c) => c.title), y, true) + 8;
    note.lines.filter((l) => l.total !== 0).forEach((line, i) => {
      if (y > doc.page.height - 200) {
        doc.addPage();
        y = 40;
      }
      y = row(columns.map((c) => c.value(line, i)), y) + 6;
      doc.moveTo(left, y - 3).lineTo(right, y - 3).strokeColor(LINE).stroke();
    });

    // ---------- Totals ----------
    const totals: Array<[string, string]> = [
      ['Taxable value', money(note.totals.taxable)],
      ...(note.interState
        ? [['IGST', money(note.totals.igst)] as [string, string]]
        : [['CGST', money(note.totals.cgst)], ['SGST', money(note.totals.sgst)]] as Array<[string, string]>),
    ];
    y += 6;
    for (const [label, value] of totals) {
      doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(label, right - 220, y, { width: 120 });
      doc.fillColor(INK).text(`Rs. ${value}`, right - 100, y, { width: 100, align: 'right' });
      y += 14;
    }
    doc.moveTo(right - 220, y).lineTo(right, y).strokeColor(INK).stroke();
    y += 6;
    doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text('Total credited', right - 220, y, { width: 120 });
    doc.text(`Rs. ${money(note.totals.total)}`, right - 120, y, { width: 120, align: 'right' });
    y += 20;
    doc.font('Helvetica').fontSize(9).fillColor(INK).text(note.amountInWords, left, y, { width, align: 'right' });

    // ---------- Notes ----------
    y = doc.y + 24;
    doc.fontSize(8).fillColor(MUTED).text(
      [
        `This credit note reduces the value of invoice ${note.invoice.number}, and the GST charged on it, by the amounts above.`,
        'A partial refund is shared between the invoice lines in proportion to what each still had left.',
        'This is a computer-generated credit note and needs no signature.',
      ].join('\n'),
      left,
      y,
      { width },
    );

    doc.end();
  });
