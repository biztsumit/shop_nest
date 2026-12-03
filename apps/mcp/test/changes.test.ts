import type { AdminProductDetail } from '@shop/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmModeFrom } from '../src/confirm.js';
import { calls, connect, fakeApi, json, problem, text, type Admin, type FakeApi } from './harness.js';

// The three changes: each reads first, asks the admin (a form, when the app has them), and
// only then sends the change, with "only if the stock is still N" for stock.

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PRODUCT = uuid(10);
const M = uuid(11);

const product: AdminProductDetail = {
  id: PRODUCT, name: 'Leather Sandals', slug: 'leather-sandals', status: 'ACTIVE', price: 129_900, stock: 3, variantCount: 1,
  updatedAt: '2026-11-30T08:35:00.000Z', description: '', fitNote: '', categoryId: null, hsnCode: '6403', gstRate: 5, images: [],
  variants: [{ id: M, options: { size: 'UK 8' }, sku: 'LSD-UK8', price: 129_900, compareAtPrice: null, stock: 3, lowStockAt: 5 }],
};

let fake: FakeApi;
let admin: Admin;
beforeEach(() => {
  fake = fakeApi();
  admin = { answer: 'accept', asked: [] };
  fake.answers[`/admin/products/${PRODUCT}`] = () => json(product);
  fake.answers[`PATCH /admin/variants/${M}`] = () => json(product);
  fake.answers[`PATCH /admin/products/${PRODUCT}`] = () => json(product);
});

const call = async (name: string, args: Record<string, unknown>, who: Admin | undefined = admin) =>
  (await connect(fake, undefined, who)).callTool({ name, arguments: args });
const patches = () => fake.requests.filter((r) => r.method === 'PATCH');

describe('set_stock', () => {
  it('a restock: adds to what it read, asks first, and saves only if the stock is still that', async () => {
    const out = text(await call('set_stock', { productId: PRODUCT, variantId: M, add: 20 }));

    expect(admin.asked).toEqual(['Change Leather Sandals (size UK 8): stock 3 → 23?']);
    expect(patches()).toEqual([expect.objectContaining({ path: `/admin/variants/${M}`, body: { stock: 23, ifStock: 3 } })]);
    expect(out).toBe("Changed Leather Sandals (size UK 8): stock 3 → 23 (confirmed by you in the form). It's in the activity log.");
  });

  it('a count: sets the new total', async () => {
    await call('set_stock', { productId: PRODUCT, variantId: M, stock: 10 });
    expect(patches()[0]!.body).toEqual({ stock: 10, ifStock: 3 });
  });

  it('declined: nothing is sent, and it says so (not an error: the admin decided)', async () => {
    admin.answer = 'decline';
    const result = await call('set_stock', { productId: PRODUCT, variantId: M, add: 20 });

    expect(result.isError).toBeFalsy();
    expect(text(result).startsWith('Not changed (you declined it): Leather Sandals (size UK 8): stock 3 → 23. ')).toBe(true);
    expect(patches()).toEqual([]);
  });

  it('a closed form counts as no', async () => {
    admin.answer = 'cancel';
    expect(text(await call('set_stock', { productId: PRODUCT, variantId: M, add: 1 }))).toContain('Not changed (the confirmation was cancelled)');
    expect(patches()).toEqual([]);
  });

  it('an order in between: the API refuses, and the tool says to read it again', async () => {
    fake.answers[`PATCH /admin/variants/${M}`] = () => json(problem(409, 'The stock has changed since it was read: it is now 2. Check it and try again.'), 409);
    const result = await call('set_stock', { productId: PRODUCT, variantId: M, add: 20 });
    expect(result.isError).toBe(true);
    expect(text(result)).toBe('The stock has changed since it was read: it is now 2. Check it and try again. (HTTP 409)');
  });

  it('an app without confirmation forms: relies on its permission prompt, and says so', async () => {
    const out = text(await call('set_stock', { productId: PRODUCT, variantId: M, stock: 10 }, { asked: [] }));
    expect(patches()).toHaveLength(1);
    expect(out).toContain("(approved in Claude's permission prompt (this app has no confirmation forms))");
  });

  it('a decline says what to do if no form ever appeared', async () => {
    admin.answer = 'decline';
    expect(text(await call('set_stock', { productId: PRODUCT, variantId: M, add: 1 }))).toContain('set SHOP_MCP_CONFIRM=prompt in apps/mcp/.env and reconnect');
  });

  it('SHOP_MCP_CONFIRM=prompt: no form even when the app claims to have them; Claude\'s prompt is what asks', async () => {
    const out = text(await (await connect(fake, undefined, admin, 'prompt')).callTool({ name: 'set_stock', arguments: { productId: PRODUCT, variantId: M, add: 40 } }));
    expect(admin.asked).toEqual([]);
    expect(patches()[0]!.body).toEqual({ stock: 43, ifStock: 3 });
    expect(out).toBe("Changed Leather Sandals (size UK 8): stock 3 → 43 (approved in Claude's permission prompt (SHOP_MCP_CONFIRM=prompt)). It's in the activity log.");
  });

  it('needs exactly one of stock and add; no change asks nothing', async () => {
    expect((await call('set_stock', { productId: PRODUCT, variantId: M })).isError).toBe(true);
    expect((await call('set_stock', { productId: PRODUCT, variantId: M, stock: 5, add: 1 })).isError).toBe(true);
    expect(text(await call('set_stock', { productId: PRODUCT, variantId: M, stock: 3 }))).toBe('Leather Sandals (size UK 8) already has 3 in stock: nothing changed.');
    expect(admin.asked).toEqual([]);
    expect(patches()).toEqual([]);
  });

  it("a variant that isn't the product's: refused before asking", async () => {
    const result = await call('set_stock', { productId: PRODUCT, variantId: uuid(99), add: 1 });
    expect(text(result)).toBe(`Leather Sandals has no variant with id ${uuid(99)}. Use get_product to see its variants.`);
    expect(admin.asked).toEqual([]);
  });

  it('a read-only token: says what kind of token changes need', async () => {
    fake.answers[`PATCH /admin/variants/${M}`] = () => json(problem(403, 'This API token can only read. Changes need a read and write token.'), 403);
    const out = text(await call('set_stock', { productId: PRODUCT, variantId: M, add: 1 }));
    expect(out).toBe('This API token can only read. Changes need a read and write token. (HTTP 403). To make changes: make a "Read and change" token in Admin → API tokens and put it in apps/mcp/.env.');
  });
});

describe('SHOP_MCP_CONFIRM', () => {
  it('is "form" unless it says "prompt"; a typo falls back to the safer one', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});   // the typo warnings
    expect([undefined, '', 'form', 'prompt', 'Prompt', 'none'].map(confirmModeFrom)).toEqual(['form', 'form', 'form', 'prompt', 'form', 'form']);
  });
});

describe('set_warn_at', () => {
  it('asks, then sends only the new number', async () => {
    const out = text(await call('set_warn_at', { productId: PRODUCT, variantId: M, warnAt: 2 }));
    expect(admin.asked).toEqual(['Change Leather Sandals (size UK 8): warn at 5 → 2?']);
    expect(patches()[0]!.body).toEqual({ lowStockAt: 2 });
    expect(out).toContain('Changed Leather Sandals (size UK 8): warn at 5 → 2');
  });
});

describe('set_product_status', () => {
  it('taking a product off sale says what it means for shoppers', async () => {
    await call('set_product_status', { productId: PRODUCT, status: 'DRAFT' });
    expect(admin.asked).toEqual(["Leather Sandals will be taken off sale (DRAFT): shoppers won't see it. Go ahead?"]);
    expect(patches()).toEqual([expect.objectContaining({ path: `/admin/products/${PRODUCT}`, body: { status: 'DRAFT' } })]);
  });

  it("can't archive (only on and off sale), and does nothing when it's already so", async () => {
    expect((await call('set_product_status', { productId: PRODUCT, status: 'ARCHIVED' })).isError).toBe(true);
    expect(text(await call('set_product_status', { productId: PRODUCT, status: 'ACTIVE' }))).toBe('Leather Sandals is already ACTIVE: nothing changed.');
    expect(calls(fake).filter((c) => c.startsWith('PATCH'))).toEqual([]);
  });
});
