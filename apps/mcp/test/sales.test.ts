import type { SalesReport } from '@shop/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { admin, calls, connect, fakeApi, json, problem, text, type FakeApi } from './harness.js';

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

  it('logs in, asks for the report and describes it in rupees, compared with before', async () => {
    const result = await (await connect(fake)).callTool({ name: 'sales_report', arguments: { days: 7 } });

    expect(result.isError).toBeFalsy();
    expect(fake.requests.map((r) => `${r.method} ${r.path}`)).toEqual(['POST /auth/login', 'GET /admin/reports/sales?days=7']);
    expect(fake.requests[1]!.auth).toBe('Bearer token-1');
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

  it('refuses other numbers of days before calling the API', async () => {
    const result = await (await connect(fake)).callTool({ name: 'sales_report', arguments: { days: 14 } });
    expect(result.isError).toBe(true);
    expect(fake.requests).toEqual([]);
  });

  it('keeps the token between calls, and logs in again shortly before it runs out', async () => {
    const client = await connect(fake);
    await client.callTool({ name: 'sales_report', arguments: { days: 7 } });
    fake.clock = 60_000;
    await client.callTool({ name: 'sales_report', arguments: { days: 7 } });
    fake.clock = 880_000;   // 20 seconds left of 15 minutes
    await client.callTool({ name: 'sales_report', arguments: { days: 7 } });

    expect(fake.requests.filter((r) => r.path === '/auth/login')).toHaveLength(2);
    expect(fake.requests.at(-1)!.auth).toBe('Bearer token-2');
  });

  it('logs in again once when the API says the token no longer works', async () => {
    let first = true;
    fake.answers['/admin/reports/sales'] = () => (first ? ((first = false), json(problem(401, 'Log in again'), 401)) : json(report));

    const result = await (await connect(fake)).callTool({ name: 'sales_report', arguments: { days: 7 } });
    expect(result.isError).toBeFalsy();
    expect(fake.requests.filter((r) => r.path === '/auth/login')).toHaveLength(2);
  });

  it("says so when the account isn't an admin", async () => {
    fake.answers['/auth/login'] = () => json({ user: { ...admin, role: 'CUSTOMER' }, accessToken: 't', expiresIn: 900 });
    const result = await (await connect(fake)).callTool({ name: 'sales_report', arguments: { days: 7 } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("admin@shop.test isn't an admin");
  });

  it("passes on the API's own reason when the login fails", async () => {
    fake.answers['/auth/login'] = () => json(problem(401, 'Wrong email or password'), 401);
    const result = await (await connect(fake)).callTool({ name: 'sales_report', arguments: { days: 7 } });
    expect(text(result)).toBe("Couldn't log in as admin@shop.test: Wrong email or password (HTTP 401)");
  });

  it('says how to set it up when there are no login details, without calling the API', async () => {
    const result = await (await connect(fake, { email: '', password: '' })).callTool({ name: 'sales_report', arguments: { days: 7 } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('copy apps/mcp/.env.example to apps/mcp/.env');
    expect(fake.requests).toEqual([]);
  });

  it("says the API isn't running when it can't be reached", async () => {
    fake.answers['/auth/login'] = () => { throw new TypeError('fetch failed'); };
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
