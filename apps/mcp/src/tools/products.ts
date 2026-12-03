import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  adminProductDetailSchema,
  adminProductSchema,
  pageSchema,
  productStatusSchema,
  type AdminProduct,
  type AdminProductDetail,
  type Page,
} from '@shop/shared';
import { z } from 'zod';
import type { ApiClient } from '../api-client.js';
import { list, money, more, options, plural, query, when } from '../format.js';
import { toolResult } from './result.js';

// search_products and get_product: the admin Products pages (GET /api/admin/products, /:id)

const readOnly = { readOnlyHint: true, openWorldHint: false };

export function registerProductTools(server: McpServer, api: ApiClient): void {
  server.registerTool(
    'search_products',
    {
      title: 'Search products',
      description:
        'Products as the admin sees them, drafts and archived ones too: status, category, lowest price, total stock, ' +
        'number of variants, and the id that get_product needs. Leave search empty to list them all.',
      inputSchema: {
        search: z.string().max(100).optional().describe('Words in the product name'),
        status: productStatusSchema.optional().describe('DRAFT (not on sale yet), ACTIVE (on sale) or ARCHIVED'),
        limit: z.number().int().min(1).max(50).default(20),
        cursor: z.string().optional().describe('From "More results" in an earlier answer'),
      },
      annotations: readOnly,
    },
    (input) =>
      toolResult(async () => describeProductList(await api.get(`/admin/products${query(input)}`, pageSchema(adminProductSchema)))),
  );

  server.registerTool(
    'get_product',
    {
      title: 'Product details',
      description:
        'One product with every variant: options (size, colour), SKU, price, "was" price, stock and its "warn at" number; ' +
        'also its status, GST rate and HSN code. Needs the product id (from search_products or low_stock).',
      inputSchema: { id: z.uuid().describe("The product's id") },
      annotations: readOnly,
    },
    ({ id }) => toolResult(async () => describeProduct(await api.get(`/admin/products/${id}`, adminProductDetailSchema))),
  );
}

export function describeProductList({ data, nextCursor }: Page<AdminProduct>): string {
  if (!data.length) return 'No products match.';
  return [
    `${plural(data.length, 'product')}:`,
    ...list(
      data.map(
        (p) =>
          `${p.name} [id ${p.id}]: ${p.status}, ${p.category?.name ?? 'no category'}, from ${money(p.price)}, ` +
          `${p.stock} in stock across ${plural(p.variantCount, 'variant')}`,
      ),
    ),
    ...more(nextCursor),
  ].join('\n');
}

export function describeProduct(p: AdminProductDetail): string {
  return [
    `${p.name} [id ${p.id}]: ${p.status}, /products/${p.slug}`,
    `GST ${p.gstRate}%, HSN ${p.hsnCode || 'not set'}; ${plural(p.images.length, 'photo')}; last changed ${when(p.updatedAt)}`,
    p.fitNote ? `Fit note: ${p.fitNote}` : '',
    '',
    `${plural(p.variants.length, 'variant')} (${p.stock} in stock in all):`,
    ...list(
      p.variants.map(
        (v) =>
          `${options(v.options)}${v.sku ? ` (SKU ${v.sku})` : ''}: ${money(v.price)}` +
          (v.compareAtPrice ? ` (was ${money(v.compareAtPrice)})` : '') +
          `, ${v.stock} in stock, warn at ${v.lowStockAt}` +
          (v.stock === 0 ? ', SOLD OUT' : v.stock <= v.lowStockAt ? ', LOW' : '') +
          ` [variant id ${v.id}]`,
      ),
    ),
  ]
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');   // no fit note leaves no double gap
}
