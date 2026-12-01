import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { percentChange, salesReportSchema, type SalesReport } from '@shop/shared';
import { z } from 'zod';
import type { ApiClient } from '../api-client.js';
import { list, money, options, plural } from '../format.js';
import { toolResult } from './result.js';

// sales_report and low_stock: the admin dashboard's numbers (GET /api/admin/reports/sales), as text.
//
// Why text and not the raw JSON? Money in the API is in paise (49950 = ₹499.50): a model
// reading raw numbers can easily be off by 100. Here every amount is already in rupees, and
// the comparisons with the previous period are worked out, so Claude only has to explain them.

const readOnly = { readOnlyHint: true, openWorldHint: false };

export function registerSalesTools(server: McpServer, api: ApiClient): void {
  const report = (days: number) => api.get(`/admin/reports/sales?days=${days}`, salesReportSchema);

  server.registerTool(
    'sales_report',
    {
      title: 'Sales report',
      description:
        "The shop's sales for the last 7, 30 or 90 days (India time): net sales, refunds, orders, average order, units, " +
        'new customers, each compared with the period just before; sales per day; best-selling products; ' +
        'how many orders are in each status right now; and variants low on stock. ' +
        'For another number of days, ask for the next longer period and add up its days.',
      inputSchema: {
        days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30).describe('How many days back: 7, 30 or 90'),
      },
      annotations: readOnly,
    },
    ({ days }) => toolResult(async () => describeSalesReport(await report(days))),
  );

  server.registerTool(
    'low_stock',
    {
      title: 'Low stock',
      description:
        'Variants on sale whose stock is at or under their own "warn at" number, fewest left first ' +
        '(the 20 lowest, and how many there are in all). Use get_product for a product\'s every variant.',
      inputSchema: {},
      annotations: readOnly,
    },
    () => toolResult(async () => describeLowStock(await report(7))),
  );
}

export function describeSalesReport(report: SalesReport): string {
  const { totals: now, previous: before, days } = report;
  return [
    `Sales for the last ${days} days: ${report.from} to ${report.to} (India time). Compared with the ${days} days before.`,
    '',
    `Net sales: ${compareMoney(now.net, before.net)}`,
    `  Revenue (orders paid): ${compareMoney(now.revenue, before.revenue)}`,
    `  Refunds: ${compareMoney(now.refunds, before.refunds)}`,
    `Orders paid: ${compareCount(now.orders, before.orders)}`,
    `Average order: ${compareMoney(now.averageOrder, before.averageOrder)}`,
    `Units sold: ${compareCount(now.units, before.units)}`,
    `New customers: ${compareCount(now.newCustomers, before.newCustomers)}`,
    '',
    'Best sellers:',
    ...list(report.topProducts.map((p) => `${p.name}: ${p.units} sold, ${money(p.revenue)}`)),
    '',
    'Orders in each status right now (all orders, not only this period):',
    ...list(report.ordersByStatus.map((s) => `${s.status}: ${s.count}`)),
    '',
    describeLowStock(report),
    '',
    'Per day (net sales, orders paid):',
    ...list(report.daily.map((d) => `${d.day}: ${money(d.net)}, ${d.orders}`)),
  ].join('\n');
}

export function describeLowStock({ lowStock, lowStockCount }: Pick<SalesReport, 'lowStock' | 'lowStockCount'>): string {
  return [
    `Low on stock: ${plural(lowStockCount, 'variant')} at or under their "warn at" number` +
      (lowStockCount > lowStock.length ? ` (the ${lowStock.length} with fewest left):` : ':'),
    ...list(lowStock.map((v) => `${v.productName} (${options(v.options)}): ${v.stock} left, warn at ${v.lowStockAt} [product id ${v.productId}]`)),
  ].join('\n');
}

// "₹12,400 (before: ₹10,000, +24%)"
const compareMoney = (now: number, before: number): string => `${money(now)} (before: ${money(before)}${change(now, before)})`;
const compareCount = (now: number, before: number): string => `${now} (before: ${before}${change(now, before)})`;

const change = (now: number, before: number): string => {
  const percent = percentChange(now, before);
  return percent === null ? '' : `, ${percent > 0 ? '+' : ''}${percent}%`;
};
