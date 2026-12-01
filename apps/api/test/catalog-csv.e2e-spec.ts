import type { NestExpressApplication } from '@nestjs/platform-express';
import { auditEventSchema, catalogImportResultSchema, pageSchema } from '@shop/shared';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createTestApp } from './support/create-app.js';
import { catalogFixtures } from './support/catalog-fixtures.js';
import { createTestPrisma, resetDatabase } from './support/database.js';
import { signUp } from './support/shopper.js';

describe('Products and stock as a spreadsheet (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let admin: Awaited<ReturnType<typeof signUp>>;

  const exportCsv = () => admin.as('get', '/admin/products/export.csv').expect(200);
  const importCsv = async (csv: string, apply = false) =>
    catalogImportResultSchema.parse((await request(app.getHttpServer())
      .post(`/api/admin/products/import?apply=${apply}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .set('Content-Type', 'text/csv')
      .send(csv)
      .expect(200)).body);
  const variants = (slug: string) =>
    prisma.productVariant.findMany({ where: { product: { slug } }, orderBy: { position: 'asc' }, select: { optionsKey: true, price: true, compareAtPrice: true, stock: true, sku: true, lowStockAt: true } });

  beforeAll(async () => {
    app = await createTestApp();
    prisma = createTestPrisma();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    admin = await signUp(app, 'Meera');
    await prisma.user.update({ where: { id: admin.user.id }, data: { role: 'ADMIN' } });
    const shop = catalogFixtures(prisma);
    const tees = await shop.category('t-shirts');
    await shop.product('classic-tee', {
      categoryId: tees.id,
      variants: [
        { price: 49900, stock: 10, options: { size: 'M', colour: 'Black' }, sku: 'TEE-M' },
        { price: 49950, compareAtPrice: 79900, stock: 2, options: { size: 'L', colour: 'Black' } },
      ],
    });
    await shop.product('steel-mug', { status: 'ARCHIVED', variants: [{ price: 34900, stock: 0 }] });
    await prisma.product.update({ where: { slug: 'steel-mug' }, data: { name: '=Steel Mug', hsnCode: '7323', gstRate: 12 } });
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('exports one row per variant, archived products too, safe to open in a spreadsheet', async () => {
    const res = await exportCsv();
    expect(res.headers['content-type']).toMatch(/^text\/csv/);
    expect(res.headers['content-disposition']).toBe('attachment; filename="products.csv"');
    expect(res.text.split('\r\n')).toEqual([
      '﻿product_slug,product_name,status,category,hsn_code,gst_rate,options,sku,price,was_price,stock,low_stock_at',
      'classic-tee,Classic Tee,ACTIVE,t-shirts,,18,colour=Black;size=M,TEE-M,499,,10,5',
      'classic-tee,Classic Tee,ACTIVE,t-shirts,,18,colour=Black;size=L,,499.50,799,2,5',
      "steel-mug,'=Steel Mug,ARCHIVED,,7323,12,,,349,,0,5",   // a leading = can't run as a formula
      '',
    ]);
  });

  it('the export imported back changes nothing', async () => {
    const result = await importCsv((await exportCsv()).text, true);
    expect(result).toMatchObject({ applied: false, errors: [], unchanged: 3, changes: [], productsCreated: 0, variantsUpdated: 0 });
  });

  it('a preview says what would change and saves nothing; apply saves it all, with the audit log', async () => {
    const csv = [
      'product_slug,options,stock,price,was_price,low_stock_at',
      'classic-tee,size=M;colour=Black,40,449,,5',      // options in any order
      'classic-tee,size=XL;colour=Black,6,549,,2',      // a new variant
      'classic-tee,colour=Black;size=L,2,499.50,799,5', // the same as now
    ].join('\n');
    const preview = await importCsv(csv);
    expect(preview).toMatchObject({ applied: false, errors: [], variantsUpdated: 1, variantsCreated: 1, unchanged: 1 });
    expect(preview.changes).toEqual([
      { line: 2, product: 'Classic Tee', variant: 'colour Black, size M', action: 'update', what: ['price ₹499 → ₹449', 'stock 10 → 40'] },
      { line: 3, product: 'Classic Tee', variant: 'colour Black, size XL', action: 'create', what: ['new variant: ₹549, 6 in stock'] },
    ]);
    expect((await variants('classic-tee')).map((v) => v.stock)).toEqual([10, 2]);   // nothing saved yet

    expect(await importCsv(csv, true)).toMatchObject({ applied: true, variantsUpdated: 1, variantsCreated: 1 });
    expect(await variants('classic-tee')).toEqual([
      { optionsKey: 'colour=Black;size=M', price: 44900, compareAtPrice: null, stock: 40, sku: 'TEE-M', lowStockAt: 5 },
      { optionsKey: 'colour=Black;size=L', price: 49950, compareAtPrice: 79900, stock: 2, sku: null, lowStockAt: 5 },
      { optionsKey: 'colour=Black;size=XL', price: 54900, compareAtPrice: null, stock: 6, sku: null, lowStockAt: 2 },
    ]);
    // The product's summary (kept by the database trigger) follows
    expect(await prisma.product.findUniqueOrThrow({ where: { slug: 'classic-tee' }, select: { price: true, stock: true } })).toEqual({ price: 44900, stock: 48 });

    const history = pageSchema(auditEventSchema).parse((await admin.as('get', '/admin/audit?entityType=product').expect(200)).body);
    expect(history.data[0]).toMatchObject({
      action: 'product.import',
      summary: 'Classic Tee: from a spreadsheet: 1 variant changed, 1 variant added',
      changes: { 'colour Black, size M: price': { from: 49900, to: 44900 }, 'colour Black, size M: stock': { from: 10, to: 40 } },
      actor: { name: 'Meera' },
    });
  });

  it('adds new products (drafts unless the file says otherwise) and changes product details', async () => {
    const csv = [
      'product_slug,product_name,status,category,hsn_code,gst_rate,options,sku,price,stock',
      'linen-kurta,Linen Kurta,,t-shirts,6211,5,size=M,KURTA-M,1299,4',
      'linen-kurta,Linen Kurta,,t-shirts,6211,5,size=L,KURTA-L,1399,0',
      'steel-mug,Steel Mug,active,,7323,12,,,349,15',
    ].join('\n');
    const result = await importCsv(csv, true);
    expect(result).toMatchObject({ applied: true, errors: [], productsCreated: 1, productsUpdated: 1, variantsCreated: 2, variantsUpdated: 1 });
    expect(result.changes[0]).toMatchObject({ line: 2, action: 'create', what: ['new product (draft)', 'new variant: ₹1,299, 4 in stock'] });
    expect(result.changes[2]).toMatchObject({ line: 4, what: ['name "=Steel Mug" → "Steel Mug"', 'status archived → active', 'stock 0 → 15'] });

    const kurta = await prisma.product.findUniqueOrThrow({ where: { slug: 'linen-kurta' }, include: { category: true } });
    expect(kurta).toMatchObject({ name: 'Linen Kurta', status: 'DRAFT', hsnCode: '6211', gstRate: 5, price: 129900, stock: 4, category: { slug: 't-shirts' } });
    expect((await variants('linen-kurta')).map((v) => v.sku)).toEqual(['KURTA-M', 'KURTA-L']);
    expect(await prisma.product.findUniqueOrThrow({ where: { slug: 'steel-mug' }, select: { name: true, status: true } })).toEqual({ name: 'Steel Mug', status: 'ACTIVE' });
    expect(await prisma.auditEvent.findFirst({ where: { entityId: kurta.id } })).toMatchObject({ action: 'product.create', summary: 'Created "Linen Kurta" from a spreadsheet (draft, 2 variants)' });
  });

  it('one mistake anywhere and nothing is saved: every problem listed by line', async () => {
    const csv = [
      'product_slug,product_name,category,options,sku,price,was_price,stock',
      'classic-tee,Classic Tee,t-shirts,colour=Black;size=M,,449,,40',           // fine on its own
      'classic-tee,Classic Tees,t-shirts,colour=Black;size=L,TEE-M,499,,1',       // another name; another variant's SKU
      'classic-tee,Classic Tee,t-shirts,colour=Black;size=M,,449,,40',           // the same variant again
      'new-hat,,hats,,,abc,,1',                                                   // no name; no such category; bad price
      'new-cap,New Cap,,,,,,1',                                                   // a new variant needs a price
      'classic-tee,Classic Tee,t-shirts,colour=Navy;size=M,,500,400,1',           // 'was' lower than the price
    ].join('\n');
    const result = await importCsv(csv, true);
    expect(result.applied).toBe(false);
    expect(result.errors).toEqual([
      { line: 3, message: "product_name isn't the same as on line 2: rows of one product (classic-tee) must agree" },
      { line: 3, message: 'SKU TEE-M already belongs to another variant (of classic-tee)' },
      { line: 4, message: 'the same variant (colour Black, size M) as line 2' },
      { line: 5, message: 'price must be in rupees, like 499 or 1299.50' },
      { line: 6, message: 'new-cap is new: give it a price' },
      { line: 7, message: 'was_price must be higher than the price (or empty)' },
    ]);
    expect((await variants('classic-tee')).map((v) => v.stock)).toEqual([10, 2]);

    // Once the cells are fine, what only the shop can check
    const second = await importCsv('product_slug,category,options,price\nnew-hat,hats,,499\n', true);
    expect(second.errors).toEqual([
      { line: 2, message: 'category "hats" doesn\'t exist: use a category\'s slug, from the Categories page' },
      { line: 2, message: 'new-hat is a new product: give it a product_name' },
    ]);
    expect(await prisma.product.count({ where: { slug: 'new-hat' } })).toBe(0);
  });

  it('over HTTP: admins only; the file must be sent as text/csv', async () => {
    const riya = await signUp(app, 'Riya');
    await riya.as('get', '/admin/products/export.csv').expect(403);
    await request(app.getHttpServer()).post('/api/admin/products/import').set('Authorization', `Bearer ${riya.accessToken}`).set('Content-Type', 'text/csv').send('product_slug,options\n').expect(403);
    const json = await admin.as('post', '/admin/products/import', { csv: 'product_slug,options' }).expect(415);
    expect(json.body.detail).toBe('Send the CSV file itself as the body, with Content-Type: text/csv.');
    expect((await importCsv('sku,stock\nTEE-M,4\n')).errors).toEqual([
      { line: 1, message: 'The file needs a "product_slug" column: it says which variant each row is.' },
      { line: 1, message: 'The file needs a "options" column: it says which variant each row is.' },
    ]);
  });
});
