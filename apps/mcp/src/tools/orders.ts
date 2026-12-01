import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  adminOrderSchema,
  adminOrderSummarySchema,
  orderNumberSchema,
  orderStatusSchema,
  pageSchema,
  RETURN_REASONS,
  type AdminOrder,
  type AdminOrderSummary,
  type Page,
} from '@shop/shared';
import { z } from 'zod';
import type { ApiClient } from '../api-client.js';
import { list, maskEmail, money, more, options, plural, query, shopperText, when } from '../format.js';
import { toolResult } from './result.js';

// find_orders and get_order: the admin Orders pages (GET /api/admin/orders, /api/admin/orders/:number)

const readOnly = { readOnlyHint: true, openWorldHint: false };

export function registerOrderTools(server: McpServer, api: ApiClient): void {
  server.registerTool(
    'find_orders',
    {
      title: 'Find orders',
      description:
        'Orders, newest first. Filter by status, and/or search by order number ("SN000123") or part of the customer\'s email. ' +
        'Statuses: PENDING_PAYMENT (waiting for online payment), CONFIRMED (cash on delivery, ready to ship), ' +
        'PAID (paid online, ready to ship), SHIPPED, DELIVERED, RETURNED (cash on delivery refused at the door), ' +
        'CANCELLED, EXPIRED (never paid), REFUNDED (in full). Orders waiting to be shipped are PAID and CONFIRMED.',
      inputSchema: {
        status: orderStatusSchema.optional(),
        search: z.string().max(100).optional().describe('An order number or part of an email'),
        limit: z.number().int().min(1).max(50).default(20),
        cursor: z.string().optional().describe('From "More results" in an earlier answer'),
      },
      annotations: readOnly,
    },
    (input) =>
      toolResult(async () => describeOrderList(await api.get(`/admin/orders${query(input)}`, pageSchema(adminOrderSummarySchema)))),
  );

  server.registerTool(
    'get_order',
    {
      title: 'Order details',
      description:
        'Everything about one order: status and its dates, items, totals, payment, refunds, the parcel and its tracking, returns, ' +
        'and where it is delivered (city, state, PIN code).',
      inputSchema: { number: orderNumberSchema.describe('The order number, like SN000123') },
      annotations: readOnly,
    },
    ({ number }) => toolResult(async () => describeOrder(await api.get(`/admin/orders/${number}`, adminOrderSchema))),
  );
}

export function describeOrderList({ data, nextCursor }: Page<AdminOrderSummary>): string {
  if (!data.length) return 'No orders match.';
  return [
    `${plural(data.length, 'order')}, newest first:`,
    ...list(
      data.map(
        (o) =>
          `${o.number}: ${o.status}, ${money(o.total)}, ${plural(o.itemCount, 'item')} (${o.firstItem.productName}` +
          `${o.itemCount > 1 ? ' and more' : ''}), ${o.customer.name} <${maskEmail(o.customer.email)}>, placed ${when(o.createdAt)}`,
      ),
    ),
    ...more(nextCursor),
  ].join('\n');
}

export function describeOrder(o: AdminOrder): string {
  const a = o.shippingAddress;
  const dates = [
    ['placed', o.createdAt],
    ['paid', o.paidAt],
    ['shipped', o.shippedAt],
    ['delivered', o.deliveredAt],
    ['cancelled', o.cancelledAt],
    ['returned', o.returnedAt],
  ].filter((d): d is [string, string] => d[1] !== null);

  return [
    `Order ${o.number}: ${o.status}` + (o.status === 'PENDING_PAYMENT' && o.expiresAt ? ` (expires ${when(o.expiresAt)})` : ''),
    `Customer: ${o.customer.name} <${maskEmail(o.customer.email)}>` + (o.business ? `, business ${o.business.name} (GSTIN ${o.business.gstin})` : ''),
    `Deliver to: ${a.city}, ${a.state} ${a.pincode}`,
    ...dates.map(([what, at]) => `${what[0]!.toUpperCase()}${what.slice(1)}: ${when(at)}`),
    o.exchangeFor ? `Replacement order for exchange ${o.exchangeFor}` : '',
    '',
    'Items:',
    ...list(o.items.map((i) => `${i.productName} (${options(i.options)}) × ${i.quantity} at ${money(i.unitPrice)} = ${money(i.lineTotal)}`)),
    '',
    `Subtotal ${money(o.subtotal)}` +
      (o.discount ? `, discount −${money(o.discount)}${o.couponCode ? ` (coupon ${o.couponCode})` : ''}` : '') +
      `, delivery ${money(o.shippingFee)}` +
      (o.codFee ? `, cash on delivery fee ${money(o.codFee)}` : '') +
      `: total ${money(o.total)}` +
      (o.storeCreditUsed ? ` (${money(o.storeCreditUsed)} of it with store credit)` : ''),
    // Paid or not goes by paidAt: an order can be paid with no payment record (cash on delivery,
    // store credit covering it all, orders made by the demo seed)
    `Payment: ${o.paymentMethod === 'COD' ? 'cash on delivery' : 'online'}, ${o.paidAt ? 'paid' : 'not paid yet'}` +
      (o.payment ? ` (${o.payment.status}${o.payment.refundedAmount ? `, ${money(o.payment.refundedAmount)} refunded` : ''})` : ''),
    ...(o.refunds.length
      ? ['Refunds:', ...list(o.refunds.map((r) => `${money(r.amount)} ${r.status} on ${when(r.createdAt)}: ${r.reason}${r.storeCredit ? ` (${money(r.storeCredit)} to store credit)` : ''}`))]
      : []),
    '',
    o.shipment
      ? `Parcel: ${o.shipment.courierName ?? o.shipment.provider}, tracking ${o.shipment.awb ?? 'not yet'}, ` +
        `latest "${o.shipment.status}" (${when(o.shipment.statusAt)})${o.shipment.trackingUrl ? `, ${o.shipment.trackingUrl}` : ''}`
      : o.shippedAt
        ? 'Parcel: shipped, with no tracking details recorded'
        : 'Parcel: not booked yet',
    ...(o.returns.length
      ? [
          'Returns:',
          ...list(
            o.returns.map(
              (r) =>
                `${r.number}: ${r.status}, ${r.resolution === 'EXCHANGE' ? 'exchange' : `refund ${money(r.refundAmount)} to ${r.refundTo === 'STORE_CREDIT' ? 'store credit' : 'the original payment'}`}, ` +
                `${RETURN_REASONS[r.reason]}, ${plural(r.items.reduce((n, i) => n + i.quantity, 0), 'item')}, asked ${when(r.createdAt)}` +
                (r.note ? `. Note: ${shopperText(r.note)}` : '') +
                (r.rejectionReason ? `. Rejected: ${r.rejectionReason}` : ''),
            ),
          ),
        ]
      : []),
  ]
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');   // optional lines left out leave no double gaps
}
