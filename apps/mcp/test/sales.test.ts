import type { SalesReport } from '@shop/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { calls, connect, fakeApi, json, problem, text, TOKEN, type FakeApi } from './harness.js';

const totals = (net: number) => ({ revenue: net + 10_000, refunds: 10_000, net, orders: 4, averageOrder: 250_000, units: 6, newCustomers: 1 });

const report: SalesReport = {
  days: 7,
  from: '2026-11-24',
  to: '2026-11-30',
  totals: totals(1_240_000),
  previous: totals(1_000_000),
  daily: [{ day: '2026-11-30', net: 49_950, orders: 1 }],
  topProducts: [{ name: 'Denim jacket', slug: 'denim-jacket', units: 3, revenue: 899_700 }],
  ordersByStatus: [{ status: 'PAID', count: 2 }],
  lowStock: [{ productId: '7b6f2a8e-2f7c-4a43-9b0e-6a1d5b1c2d3e', productName: 'Linen shirt', slug: 'linen-shirt', options: { size: 'M', colour: 'White' }, stock: 2, lowStockAt: 5 }],
  lowStockCount: 1,
};

let fake: FakeApi;

beforeEach(() => {
  fake = fakeApi();
  fake.answers['/admin/reports/sales'] = () => json(report);
});

describe('sales_report', () => {
  it('is listed, read-only, with days limited to 7, 30 or 90', async () => {
    const { tools } = await (await connect(fake)).listTools();
    const tool = tools.find((t) => t.name === 'sales_report');
    expect(tool?.annotations?.readOnlyHint).toBe(true);
    expect(JSON.stringify(tool?.inputSchema)).toContain('90');
  });

  it('asks for the report with the API token and describes it in rupees, compared with before', async () => {
    const result = await (await connect(fake)).callTool({ name: 'sales_report', arguments: { days: 7 } });

    expect(result.isError).toBeFalsy();
    expect(calls(fake)).toEqual(['GET /admin/reports/sales?days=7']);
    expect(fake.requests[0]!.auth).toBe(`Bearer ${TOKEN}`);
    const out = text(result);
    expect(out).toContain('2026-11-24 to 2026-11-30');
    expect(out).toContain('Net sales: ₹12,400 (before: ₹10,000, +24%)');
    expect(out).toContain('Denim jacket: 3 sold, ₹8,997');
    expect(out).toContain('Linen shirt (size M, colour White): 2 left, warn at 5');
    expect(out).toContain('2026-11-30: ₹499.50, 1');
  });

  it('asks for 30 days when no number is given', async () => {
    await (await connect(fake)).callTool({ name: 'sales_report', arguments: {} });
    expect(fake.requests.at(-1)!.path).toBe('/admin/reports/sales?days=30');
  });

  it('asks for exact dates, and says which period it compared with', async () => {
    fake.answers['/admin/reports/sales'] = () => json({ ...report, days: 30, from: '2026-11-01', to: '2026-11-30' });
    const out = text(await (await connect(fake)).callTool({ name: 'sales_report', arguments: { from: '2026-11-01', to: '2026-11-30' } }));

    expect(calls(fake)).toEqual(['GET /admin/reports/sales?from=2026-11-01&to=2026-11-30']);
    expect(out.split('\n')[0]).toBe('Sales from 2026-11-01 to 2026-11-30 (30 days, India time), compared with the 30 days before: 2026-10-02 to 2026-10-31.');
  });

  it("passes on the API's reason for refusing dates, field by field, so the model can correct them", async () => {
    fake.answers['/admin/reports/sales'] = () =>
      json({ ...problem(422, '1 field is invalid'), errors: [{ path: 'to', message: "can't be after today (2026-12-02 in India)" }] }, 422);
    const result = await (await connect(fake)).callTool({ name: 'sales_report', arguments: { from: '2026-12-01', to: '2026-12-31' } });

    expect(result.isError).toBe(true);
    expect(text(result)).toBe("1 field is invalid (to: can't be after today (2026-12-02 in India)) (HTTP 422)");
  });

  it('refuses a date that is not a date before calling the API', async () => {
    const result = await (await connect(fake)).callTool({ name: 'sales_report', arguments: { from: '1 Nov', to: '2026-11-30' } });
    expect(result.isError).toBe(true);
    expect(fake.requests).toEqual([]);
  });

  it('refuses other numbers of days before calling the API', async () => {
    const result = await (await connect(fake)).callTool({ name: 'sales_report', arguments: { days: 14 } });
    expect(result.isError).toBe(true);
    expect(fake.requests).toEqual([]);
  });
});

describe('the API token', () => {
  it('says how to set it up when there is none, without calling the API', async () => {
    const result = await (await connect(fake, '')).callTool({ name: 'sales_report', arguments: { days: 7 } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('has no API token yet: copy apps/mcp/.env.example to apps/mcp/.env and set SHOP_API_TOKEN');
    expect(fake.requests).toEqual([]);
  });

  it("says so when it isn't a shop token (a password pasted by mistake), without sending it anywhere", async () => {
    const result = await (await connect(fake, 'my-admin-password')).callTool({ name: 'sales_report', arguments: { days: 7 } });
    expect(text(result)).toContain(`doesn't look like a shop API token (they start with "shn_")`);
    expect(fake.requests).toEqual([]);
  });

  it("passes on the API's reason when the token no longer works, with how to make a new one", async () => {
    fake.answers['/admin/reports/sales'] = () => json(problem(401, 'This API token no longer works. Make a new one in the admin area (API tokens).'), 401);
    const out = text(await (await connect(fake)).callTool({ name: 'sales_report', arguments: { days: 7 } }));
    expect(out).toContain('This API token no longer works. Make a new one in the admin area (API tokens). (HTTP 401). To set up a new one:');
  });

  it("passes on a 403 as it is (a read-only token, someone no longer an admin)", async () => {
    fake.answers['/admin/reports/sales'] = () => json(problem(403, "You don't have permission to do that."), 403);
    expect(text(await (await connect(fake)).callTool({ name: 'sales_report', arguments: { days: 7 } }))).toBe("You don't have permission to do that. (HTTP 403)");
  });

  it("says the API isn't running when it can't be reached", async () => {
    fake.answers['/admin/reports/sales'] = () => { throw new TypeError('fetch failed'); };
    const result = await (await connect(fake)).callTool({ name: 'sales_report', arguments: { days: 7 } });
    expect(text(result)).toContain("The shop's API isn't answering at http://api.test/api");
  });
});

describe('low_stock', () => {
  it("lists the report's low-stock variants with their product ids, and how many there are in all", async () => {
    fake.answers['/admin/reports/sales'] = () => json({ ...report, lowStockCount: 23 });
    const out = text(await (await connect(fake)).callTool({ name: 'low_stock', arguments: {} }));
    expect(calls(fake)).toEqual(['GET /admin/reports/sales?days=7']);
    expect(out).toContain('23 variants at or under their "warn at" number (the 1 with fewest left)');
    expect(out).toContain('Linen shirt (size M, colour White): 2 left, warn at 5 [product id 7b6f2a8e-2f7c-4a43-9b0e-6a1d5b1c2d3e]');
    expect(out).not.toContain('Net sales');
  });
});
