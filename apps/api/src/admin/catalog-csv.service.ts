import { Injectable, Logger } from '@nestjs/common';
import {
  CATALOG_CSV_COLUMNS,
  formatPrice,
  LOW_STOCK_DEFAULT,
  readCatalogCsv,
  type CatalogImportError,
  type CatalogImportResult,
  type CatalogImportRow,
  type ProductStatus,
} from '@shop/shared';
import { AuditService } from '../audit/audit.service.js';
import type { Changes } from '../audit/changes.js';
import { normaliseOptions, optionsKey } from '../catalog/variant-options.js';
import type { Prisma, Product, ProductVariant } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { csvCell } from './admin-reports.service.js';
import { variantLabel } from './admin-catalog.service.js';
import { rethrowUnique } from './prisma-errors.js';

type ProductData = { name?: string; status?: ProductStatus; categoryId?: string | null; hsnCode?: string; gstRate?: number };
type VariantData = { sku?: string | null; price?: number; compareAtPrice?: number | null; stock?: number; lowStockAt?: number };

// What one product's rows will do
type Plan = {
  slug: string;
  existing: (Product & { variants: ProductVariant[]; category: { slug: string } | null }) | null;
  product: ProductData;   // the fields that change (a new product: all of them)
  productWhat: string[];
  variants: Array<{ row: CatalogImportRow; key: string; existing: ProductVariant | null; data: VariantData; what: string[] }>;
};

// The export writes prices like the admin types them: 499, or 1299.50
const rupees = (paise: number) => (paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2));
const money = (paise: number | null) => (paise === null ? 'none' : formatPrice(paise));
const orNone = (text: string | null) => text || 'none';

// The catalog as a spreadsheet: one row per variant, out (export) and back in (import).
// An import is checked as a whole first: one mistake anywhere and NOTHING is saved, so a file is
// never half applied. Variants missing from the file are left alone (nothing is ever deleted).
@Injectable()
export class CatalogCsvService {
  private readonly logger = new Logger(CatalogCsvService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // Every product (archived ones too), by slug, its variants in their order
  async exportCsv(): Promise<string> {
    const products = await this.prisma.product.findMany({
      orderBy: { slug: 'asc' },
      include: { category: { select: { slug: true } }, variants: { orderBy: [{ position: 'asc' }, { id: 'asc' }] } },
    });
    const lines = products.flatMap((p) =>
      p.variants.map((v) => [
        p.slug, p.name, p.status, p.category?.slug ?? '', p.hsnCode, String(p.gstRate),
        v.optionsKey, v.sku ?? '', rupees(v.price), v.compareAtPrice === null ? '' : rupees(v.compareAtPrice), String(v.stock), String(v.lowStockAt),
      ]),
    );
    return [[...CATALOG_CSV_COLUMNS], ...lines].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  // apply = false: only says what would happen
  async importCsv(text: string, apply: boolean, actorId: string): Promise<CatalogImportResult> {
    const { rows, errors } = readCatalogCsv(text);
    const plans = await this.plan(rows, errors);
    errors.sort((a, b) => a.line - b.line);
    const result = summarise(plans, errors);
    if (!apply || errors.length > 0 || result.changes.length === 0) return result;

    try {
      await this.prisma.$transaction((tx) => this.save(tx, plans, actorId), { timeout: 60_000 });
    } catch (err) {
      return rethrowUnique(err, {
        sku: 'One of the SKUs was taken by another variant a moment ago. Check the file again.',
        slug: 'A product with one of these slugs was added a moment ago. Check the file again.',
        options_key: 'A variant with the same options was added a moment ago. Check the file again.',
      });
    }
    this.logger.log({ actorId, created: result.productsCreated, variantsUpdated: result.variantsUpdated, variantsCreated: result.variantsCreated }, 'Catalog imported');
    return { ...result, applied: true };
  }

  // Compares each row with the shop as it is now, adding to `errors` what can't be done
  private async plan(rows: CatalogImportRow[], errors: CatalogImportError[]): Promise<Plan[]> {
    if (rows.length === 0) return [];
    rows = rows.map((r) => ({ ...r, options: normaliseOptions(r.options) }));   // "colour Black, size M", whatever the order in the file
    const slugs = [...new Set(rows.map((r) => r.slug))];
    const skus = rows.flatMap((r) => (r.sku ? [r.sku] : []));
    const categorySlugs = rows.flatMap((r) => (r.category ? [r.category] : []));
    const [products, categories, skuOwners] = await Promise.all([
      this.prisma.product.findMany({
        where: { slug: { in: slugs } },
        include: { category: { select: { slug: true } }, variants: { orderBy: [{ position: 'asc' }, { id: 'asc' }] } },
      }),
      this.prisma.category.findMany({ where: { slug: { in: categorySlugs } }, select: { id: true, slug: true } }),
      this.prisma.productVariant.findMany({ where: { sku: { in: skus } }, select: { id: true, sku: true, product: { select: { slug: true } } } }),
    ]);
    const productBySlug = new Map(products.map((p) => [p.slug, p]));
    const categoryId = new Map(categories.map((c) => [c.slug, c.id]));
    const skuOwner = new Map(skuOwners.map((v) => [v.sku!, v]));
    const skuLine = new Map<string, number>();

    const groups = new Map<string, CatalogImportRow[]>();
    for (const row of rows) groups.set(row.slug, [...(groups.get(row.slug) ?? []), row]);

    const plans: Plan[] = [];
    for (const [slug, group] of groups) {
      const existing = productBySlug.get(slug) ?? null;
      const fail = (line: number, message: string) => errors.push({ line, message });

      // The product's own fields are on every one of its rows: they must agree
      const seen = new Map<string, { value: unknown; line: number }>();
      for (const row of group) {
        const fields = { product_name: row.name, status: row.status, category: row.category, hsn_code: row.hsnCode, gst_rate: row.gstRate };
        for (const [column, value] of Object.entries(fields)) {
          if (value === undefined) continue;
          const first = seen.get(column);
          if (!first) seen.set(column, { value, line: row.line });
          else if (first.value !== value) fail(row.line, `${column} isn't the same as on line ${first.line}: rows of one product (${slug}) must agree`);
        }
      }
      const wanted = <T>(column: string) => seen.get(column)?.value as T | undefined;
      const category = wanted<string | null>('category');
      const wantedCategoryId = category === undefined || category === null ? category : categoryId.get(category);
      if (category && !wantedCategoryId) fail(seen.get('category')!.line, `category "${category}" doesn't exist: use a category's slug, from the Categories page`);
      if (!existing && wanted('product_name') === undefined) fail(group[0]!.line, `${slug} is a new product: give it a product_name`);

      const plan: Plan = { slug, existing, product: {}, productWhat: [], variants: [] };
      const next: ProductData = {
        name: wanted<string>('product_name'),
        status: wanted<ProductStatus>('status'),
        categoryId: wantedCategoryId,
        hsnCode: wanted<string>('hsn_code'),
        gstRate: wanted<number>('gst_rate'),
      };
      if (!existing) {
        // New products are drafts unless the file says otherwise: nothing goes on sale by surprise
        plan.product = { name: next.name, status: next.status ?? 'DRAFT', categoryId: next.categoryId ?? null, hsnCode: next.hsnCode ?? '', gstRate: next.gstRate ?? 18 };
        plan.productWhat = [`new product (${plan.product.status!.toLowerCase()})`];
      } else {
        const change = (field: keyof ProductData, label: string, from: string, to: string) => {
          if (next[field] === undefined || next[field] === existing[field]) return;
          (plan.product as Record<string, unknown>)[field] = next[field];
          plan.productWhat.push(`${label} ${from} → ${to}`);
        };
        change('name', 'name', `"${existing.name}"`, `"${next.name}"`);
        change('status', 'status', existing.status.toLowerCase(), String(next.status).toLowerCase());
        change('categoryId', 'category', orNone(existing.category?.slug ?? null), orNone(category ?? null));
        change('hsnCode', 'HSN code', orNone(existing.hsnCode), orNone(next.hsnCode ?? null));
        change('gstRate', 'GST rate', `${existing.gstRate}%`, `${next.gstRate}%`);
      }

      const lineOf = new Map<string, number>();
      let added = 0;
      for (const row of group) {
        const key = optionsKey(row.options);
        const label = variantLabel(row.options);
        if (lineOf.has(key)) {
          fail(row.line, `the same variant (${label}) as line ${lineOf.get(key)}`);
          continue;
        }
        lineOf.set(key, row.line);
        const variant = existing?.variants.find((v) => v.optionsKey === key) ?? null;
        if (!variant && row.price === undefined) {
          fail(row.line, Object.keys(row.options).length === 0 ? `${slug} is new: give it a price` : `${slug} has no ${label} yet: give the new variant a price`);
          continue;
        }
        if (!variant && (existing?.variants.length ?? 0) + ++added > 100) fail(row.line, `${slug} would have more than 100 variants`);

        const price = row.price ?? variant!.price;
        const was = row.wasPrice !== undefined ? row.wasPrice : (variant?.compareAtPrice ?? null);
        if (was !== null && was <= price) fail(row.line, `the 'was' price (${formatPrice(was)}) must be higher than the price (${formatPrice(price)})`);
        if (row.sku) {
          const owner = skuOwner.get(row.sku);
          if (owner && owner.id !== variant?.id) fail(row.line, `SKU ${row.sku} already belongs to another variant (of ${owner.product.slug})`);
          if (skuLine.has(row.sku)) fail(row.line, `SKU ${row.sku} is on line ${skuLine.get(row.sku)} too`);
          else skuLine.set(row.sku, row.line);
        }

        const data: VariantData = {};
        const what: string[] = [];
        if (!variant) {
          Object.assign(data, { price, compareAtPrice: was, stock: row.stock ?? 0, lowStockAt: row.lowStockAt ?? LOW_STOCK_DEFAULT, sku: row.sku ?? null });
          what.push(`new variant: ${formatPrice(price)}, ${data.stock} in stock`);
        } else {
          const change = <K extends keyof VariantData>(field: K, label: string, show: (v: never) => string, value: VariantData[K] | undefined) => {
            if (value === undefined || value === variant[field]) return;
            data[field] = value;
            what.push(`${label} ${show(variant[field] as never)} → ${show(value as never)}`);
          };
          change('price', 'price', money, row.price);
          change('compareAtPrice', "'was' price", money, row.wasPrice);
          change('stock', 'stock', String, row.stock);
          change('lowStockAt', 'low-stock warning at', String, row.lowStockAt);
          change('sku', 'SKU', orNone, row.sku);
        }
        plan.variants.push({ row, key, existing: variant, data, what });
      }
      plans.push(plan);
    }
    return plans;
  }

  private async save(tx: Prisma.TransactionClient, plans: Plan[], actorId: string): Promise<void> {
    for (const plan of plans) {
      const changed = plan.variants.filter((v) => v.what.length > 0);
      if (plan.existing && plan.productWhat.length === 0 && changed.length === 0) continue;

      let productId = plan.existing?.id;
      let name = plan.existing?.name ?? plan.product.name!;
      if (!plan.existing) {
        const created = await tx.product.create({ data: { ...(plan.product as Required<ProductData>), slug: plan.slug } });
        productId = created.id;
      } else if (plan.productWhat.length > 0) {
        name = (await tx.product.update({ where: { id: plan.existing.id }, data: plan.product })).name;
      }
      // One by one: the database trigger keeps the product's price/stock summary
      let position = plan.existing?.variants.length ?? 0;
      const changes: Changes = {};
      for (const v of changed) {
        const label = variantLabel(v.row.options);
        if (v.existing) {
          await tx.productVariant.update({ where: { id: v.existing.id }, data: v.data });
          for (const [field, to] of Object.entries(v.data)) changes[`${label}: ${field}`] = { from: v.existing[field as keyof VariantData], to };
        } else {
          await tx.productVariant.create({ data: { ...v.data, price: v.data.price!, productId: productId!, position: position++, options: normaliseOptions(v.row.options), optionsKey: v.key } });
          changes[`${label}: variantId`] = { from: null, to: 'added' };
        }
      }
      for (const [field, to] of Object.entries(plan.product)) {
        if (plan.existing) changes[field] = { from: plan.existing[field as keyof ProductData], to };
      }

      const updated = changed.filter((v) => v.existing).length;
      const added = changed.length - updated;
      const parts = [
        ...(plan.existing ? plan.productWhat : []),
        ...(updated > 0 ? [`${updated} ${updated === 1 ? 'variant' : 'variants'} changed`] : []),
        ...(added > 0 ? [`${added} ${added === 1 ? 'variant' : 'variants'} added`] : []),
      ];
      await this.audit.record(tx, {
        actorId,
        action: plan.existing ? 'product.import' : 'product.create',
        entityType: 'product',
        entityId: productId!,
        summary: (plan.existing
          ? `${name}: from a spreadsheet: ${parts.join(', ')}`
          : `Created "${name}" from a spreadsheet (${plan.product.status!.toLowerCase()}, ${added} ${added === 1 ? 'variant' : 'variants'})`
        ).slice(0, 500),
        changes,
      });
    }
  }
}

// The answer: counts, and what each row does
const summarise = (plans: Plan[], errors: CatalogImportError[]): CatalogImportResult => {
  const result: CatalogImportResult = { applied: false, errors, productsCreated: 0, productsUpdated: 0, variantsCreated: 0, variantsUpdated: 0, unchanged: 0, changes: [] };
  for (const plan of plans) {
    if (!plan.existing) result.productsCreated++;
    else if (plan.productWhat.length > 0) result.productsUpdated++;
    for (const [i, v] of plan.variants.entries()) {
      // The product's own changes are told on its first row
      const what = [...(i === 0 ? plan.productWhat : []), ...v.what];
      if (!v.existing) result.variantsCreated++;
      else if (v.what.length > 0) result.variantsUpdated++;
      if (what.length === 0) {
        result.unchanged++;
        continue;
      }
      result.changes.push({
        line: v.row.line,
        product: plan.existing?.name ?? plan.product.name ?? plan.slug,
        variant: variantLabel(v.row.options),
        action: v.existing ? 'update' : 'create',
        what,
      });
    }
  }
  return result;
};
