import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { adminProductDetailSchema, lowStockAtSchema, type AdminProductDetail, type AdminVariant } from '@shop/shared';
import { z } from 'zod';
import { ApiError, type ApiClient } from '../api-client.js';
import { confirmChange, notChanged, type ConfirmMode } from '../confirm.js';
import { options } from '../format.js';
import { toolResult } from './result.js';

// The only changes the MCP server can make, on purpose few and small:
//   set_stock          a variant's stock (a restock, a count correction)
//   set_warn_at        a variant's "warn at" number (low-stock alerts)
//   set_product_status on sale (ACTIVE) or not (DRAFT)
// Nothing that moves money: no prices, refunds, orders, coupons or returns. Each change:
//   1. reads the product first (the ids are checked, and the admin sees "before → after")
//   2. asks the admin (confirm.ts); nothing happens if they say no
//   3. goes through the admin API with a "read and change" token, so the audit log names the
//      token's owner, as if they'd made the change in the admin pages

const change = { readOnlyHint: false, openWorldHint: false };
const productId = z.uuid().describe("The product's id (from search_products, get_product or low_stock)");
const variantId = z.uuid().describe("The variant's id (from get_product)");

export function registerChangeTools(server: McpServer, api: ApiClient, confirm: ConfirmMode): void {
  const readProduct = (id: string) => api.get(`/admin/products/${id}`, adminProductDetailSchema);
  const variantOf = (product: AdminProductDetail, id: string): AdminVariant => {
    const variant = product.variants.find((v) => v.id === id);
    if (!variant) throw new ApiError(`${product.name} has no variant with id ${id}. Use get_product to see its variants.`);
    return variant;
  };
  const name = (product: AdminProductDetail, variant: AdminVariant) => `${product.name} (${options(variant.options)})`;

  server.registerTool(
    'set_stock',
    {
      title: 'Set stock',
      description:
        "Changes one variant's stock, after the admin confirms. Give EITHER stock (the new total, after a count) OR add " +
        '(how many arrived, for a restock). If an order changes the stock between reading and saving, nothing is saved ' +
        'and the tool says so: read it again and ask the admin.',
      inputSchema: {
        productId,
        variantId,
        stock: z.number().int().min(0).max(1_000_000).optional().describe('The new stock'),
        add: z.number().int().min(1).max(1_000_000).optional().describe('How many to add to the current stock'),
      },
      annotations: { ...change, destructiveHint: false, idempotentHint: false },
    },
    (input) =>
      toolResult(async () => {
        if ((input.stock === undefined) === (input.add === undefined)) throw new ApiError('Give either stock (the new total) or add (how many arrived), not both.');
        const product = await readProduct(input.productId);
        const variant = variantOf(product, input.variantId);
        const target = input.stock ?? variant.stock + input.add!;
        if (target === variant.stock) return `${name(product, variant)} already has ${target} in stock: nothing changed.`;

        const what = `${name(product, variant)}: stock ${variant.stock} → ${target}`;
        const ok = await confirmChange(server, `Change ${what}?`, confirm);
        if (!ok.approved) return notChanged(ok.reason, what);
        // ifStock: saved only if no order has changed the stock since it was read
        await api.patch(`/admin/variants/${variant.id}`, { stock: target, ifStock: variant.stock }, adminProductDetailSchema);
        return `Changed ${what} (${ok.how}). It's in the activity log.`;
      }),
  );

  server.registerTool(
    'set_warn_at',
    {
      title: 'Set "warn at"',
      description:
        "Changes the number at or under which a variant counts as low on stock (low_stock lists it, admins get an alert), " +
        'after the admin confirms. 0 = warn only when sold out.',
      inputSchema: { productId, variantId, warnAt: lowStockAtSchema.describe('The new "warn at" number') },
      annotations: { ...change, destructiveHint: false, idempotentHint: true },
    },
    (input) =>
      toolResult(async () => {
        const product = await readProduct(input.productId);
        const variant = variantOf(product, input.variantId);
        if (input.warnAt === variant.lowStockAt) return `${name(product, variant)} already warns at ${variant.lowStockAt}: nothing changed.`;

        const what = `${name(product, variant)}: warn at ${variant.lowStockAt} → ${input.warnAt}`;
        const ok = await confirmChange(server, `Change ${what}?`, confirm);
        if (!ok.approved) return notChanged(ok.reason, what);
        await api.patch(`/admin/variants/${variant.id}`, { lowStockAt: input.warnAt }, adminProductDetailSchema);
        return `Changed ${what} (${ok.how}). It's in the activity log.`;
      }),
  );

  server.registerTool(
    'set_product_status',
    {
      title: 'Put on sale or take off sale',
      description:
        'Puts a product on sale (ACTIVE: shoppers can find and buy it) or takes it off sale (DRAFT: hidden from the shop, ' +
        'kept with its orders and history), after the admin confirms.',
      inputSchema: { productId, status: z.enum(['ACTIVE', 'DRAFT']) },
      // Taking a product off sale hides it from every shopper at once
      annotations: { ...change, destructiveHint: true, idempotentHint: true },
    },
    (input) =>
      toolResult(async () => {
        const product = await readProduct(input.productId);
        if (product.status === input.status) return `${product.name} is already ${input.status}: nothing changed.`;

        const words = input.status === 'ACTIVE' ? 'put on sale (ACTIVE)' : 'taken off sale (DRAFT): shoppers won\'t see it';
        const what = `${product.name}: ${product.status} → ${input.status}`;
        const ok = await confirmChange(server, `${product.name} will be ${words}. Go ahead?`, confirm);
        if (!ok.approved) return notChanged(ok.reason, what);
        await api.patch(`/admin/products/${product.id}`, { status: input.status }, adminProductDetailSchema);
        return `Changed ${what} (${ok.how}). It's in the activity log.`;
      }),
  );
}
