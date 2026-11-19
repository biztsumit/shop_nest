import { Controller, Get, Header, Param, StreamableFile } from '@nestjs/common';
import { creditNoteNumberSchema, orderNumberSchema, type CreditNote, type Invoice } from '@shop/shared';
import { Auth } from '../auth/auth.decorator.js';
import type { AuthUser } from '../auth/auth-user.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { renderCreditNotePdf } from './credit-note-pdf.js';
import { renderInvoicePdf } from './invoice-pdf.js';
import { InvoicesService } from './invoices.service.js';

// The invoice of a paid order, and the credit notes of its refunds, as PDFs to save or print:
// the shopper's own, or any order for an admin. 404 while the order isn't paid (or the shop
// hasn't set up invoices). Tax documents with a name and address: never kept by a shared cache.
@Controller()
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  // GET /api/orders/SN000123/invoice
  @Auth()
  @Get('orders/:number/invoice')
  @Header('Cache-Control', 'private, no-store')
  async mine(@CurrentUser() user: AuthUser, @Param('number', { schema: orderNumberSchema }) number: string): Promise<StreamableFile> {
    return invoicePdf(await this.invoices.find(number, user.id));
  }

  // GET /api/admin/orders/SN000123/invoice
  @Auth('ADMIN')
  @Get('admin/orders/:number/invoice')
  @Header('Cache-Control', 'private, no-store')
  async any(@Param('number', { schema: orderNumberSchema }) number: string): Promise<StreamableFile> {
    return invoicePdf(await this.invoices.find(number, null));
  }

  // GET /api/orders/SN000123/credit-notes/CN2627-000001
  @Auth()
  @Get('orders/:number/credit-notes/:creditNote')
  @Header('Cache-Control', 'private, no-store')
  async myCreditNote(
    @CurrentUser() user: AuthUser,
    @Param('number', { schema: orderNumberSchema }) number: string,
    @Param('creditNote', { schema: creditNoteNumberSchema }) creditNote: string,
  ): Promise<StreamableFile> {
    return creditNotePdf(await this.invoices.findCreditNote(number, creditNote, user.id));
  }

  // GET /api/admin/orders/SN000123/credit-notes/CN2627-000001
  @Auth('ADMIN')
  @Get('admin/orders/:number/credit-notes/:creditNote')
  @Header('Cache-Control', 'private, no-store')
  async anyCreditNote(
    @Param('number', { schema: orderNumberSchema }) number: string,
    @Param('creditNote', { schema: creditNoteNumberSchema }) creditNote: string,
  ): Promise<StreamableFile> {
    return creditNotePdf(await this.invoices.findCreditNote(number, creditNote, null));
  }
}

// Binary, so a StreamableFile: sent as raw bytes, never turned into JSON or text
const invoicePdf = async (invoice: Invoice): Promise<StreamableFile> =>
  new StreamableFile(await renderInvoicePdf(invoice), {
    type: 'application/pdf',
    disposition: `attachment; filename="invoice-${invoice.number}.pdf"`,
  });

const creditNotePdf = async (note: CreditNote): Promise<StreamableFile> =>
  new StreamableFile(await renderCreditNotePdf(note), {
    type: 'application/pdf',
    disposition: `attachment; filename="credit-note-${note.number}.pdf"`,
  });
