import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { formatPrice, percentChange, salesReportSchema, type SalesReport } from '@shop/shared';
import { z } from 'zod';
import type { ApiClient } from '../api-client.js';
import { toolResult } from './result.js';

// sales_report: the admin dashboard's numbers (GET /api/admin/reports/sales), as text.
//
// Why text and not the raw JSON? Money in the API is in paise (49950 = ₹499.50): a model
// reading raw numbers can easily be off by 100. Here every amount is already in rupees, and
// the comparisons with the previous period are worked out, so Claude only has to explain them.

export function registerSalesTools(server: McpServer, api: ApiClient): void {
  server.registerTool(
    'sales_report',
    {
      title: 'Sales report',
      description:
        "The shop's sales for the last 7, 30 or 90 days (India time): net sales, refunds, orders, average order, units, " +
        'new customers, each compared with the period just before; sales per day; best-selling products; ' +
        'how many orders are in each status right now; and variants low on stock.',
      inputSchema: {
        days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30).describe('How many days back: 7, 30 or 90'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ days }) => toolResult(async () => describeSalesReport(await api.get(`/admin/reports/sales?days=${days}`, salesReportSchema))),
  );
}

export function describeSalesReport(report: SalesReport): string {
  const { totals: now, previous: before, days } = report;
  const lines = [
    `Sales for the last ${days} days: ${report.from} to ${report.to} (India time). Compared with the ${days} days before.`,
    '',
    `Net sales: ${money(now.net, before.net)}`,
    `  Revenue (orders paid): ${money(now.revenue, before.revenue)}`,
    `  Refunds: ${money(now.refunds, before.refunds)}`,
    `Orders paid: ${count(now.orders, before.orders)}`,
    `Average order: ${money(now.averageOrder, before.averageOrder)}`,
    `Units sold: ${count(now.units, before.units)}`,
    `New customers: ${count(now.newCustomers, before.newCustomers)}`,
    '',
    'Best sellers:',
    ...list(report.topProducts.map((p) => `${p.name}: ${p.units} sold, ${formatPrice(p.revenue)}`)),
    '',
    'Orders in each status right now (all orders, not only this period):',
    ...list(report.ordersByStatus.map((s) => `${s.status}: ${s.count}`)),
    '',
    `Low on stock: ${report.lowStockCount} variant${report.lowStockCount === 1 ? '' : 's'} at or under their "warn at" number` +
      (report.lowStockCount > report.lowStock.length ? ` (the ${report.lowStock.length} with fewest left):` : ':'),
    ...list(report.lowStock.map((v) => `${v.productName} (${options(v.options)}): ${v.stock} left, warn at ${v.lowStockAt}`)),
    '',
    'Per day (net sales, orders paid):',
    ...list(report.daily.map((d) => `${d.day}: ${formatPrice(d.net)}, ${d.orders}`)),
  ];
  return lines.join('\n');
}

// "₹12,400 (before: ₹10,000, +24%)"
const money = (now: number, before: number): string => `${formatPrice(now)} (before: ${formatPrice(before)}${change(now, before)})`;
const count = (now: number, before: number): string => `${now} (before: ${before}${change(now, before)})`;

const change = (now: number, before: number): string => {
  const percent = percentChange(now, before);
  return percent === null ? '' : `, ${percent > 0 ? '+' : ''}${percent}%`;
};

const list = (items: string[]): string[] => (items.length ? items.map((item) => `- ${item}`) : ['- none']);

// { size: "M", colour: "Black" } → "size M, colour Black"
const options = (values: Record<string, string>): string =>
  Object.entries(values).map(([name, value]) => `${name} ${value}`).join(', ') || 'one size';
