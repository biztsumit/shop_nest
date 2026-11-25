import type { NestExpressApplication } from '@nestjs/platform-express';
import { adminCategoryListSchema, adminCategorySchema, adminProductDetailSchema, categorySchema, problemSchema, productDetailSchema } from '@shop/shared';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createTestApp } from './support/create-app.js';
import { createTestPrisma, resetDatabase } from './support/database.js';
import { signUp } from './support/shopper.js';

describe('Size guides and fit notes (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;

  const TOPS = {
    columns: ['Size', 'Chest (in)', 'Length (in)'],
    rows: [['S', '36', '27'], ['M', '38', '28']],
    note: 'Measure a top that fits you well, laid flat.',
  };

  const admin = async () => {
    const boss = await signUp(app, 'Meera');
    await prisma.user.update({ where: { id: boss.user.id }, data: { role: 'ADMIN' } });
    return boss;
  };
  const product = (slug: string) => request(app.getHttpServer()).get(`/api/products/${slug}`).expect(200).then((r) => productDetailSchema.parse(r.body));

  beforeAll(async () => {
    app = await createTestApp();
    prisma = createTestPrisma();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it("a category's chart, or its parent's, on the product page, with the product's fit note", async () => {
    const boss = await admin();
    const clothing = categorySchema.parse((await boss.as('post', '/admin/categories', { name: 'Clothing', slug: 'clothing', sizeGuide: TOPS }).expect(201)).body);
    const tees = categorySchema.parse((await boss.as('post', '/admin/categories', { name: 'T-shirts', slug: 't-shirts', parentId: clothing.id }).expect(201)).body);
    const created = adminProductDetailSchema.parse((await boss.as('post', '/admin/products', {
      name: 'Boxy Tee', slug: 'boxy-tee', status: 'ACTIVE', categoryId: tees.id, fitNote: 'Runs small: we suggest a size up.',
      variants: [{ options: { size: 'S' }, price: 49900, stock: 5 }, { options: { size: 'M' }, price: 49900, stock: 5 }],
    }).expect(201)).body);
    expect(created.fitNote).toBe('Runs small: we suggest a size up.');

    // T-shirts has no chart: Clothing's is used
    expect(await product('boxy-tee')).toMatchObject({ fitNote: 'Runs small: we suggest a size up.', sizeGuide: TOPS });

    // Its own chart wins; taken away again, the parent's is back
    const own = { columns: ['Size', 'Chest (cm)'], rows: [['S', '91'], ['M', '96']], note: '' };
    const updated = adminCategorySchema.parse((await boss.as('patch', `/admin/categories/${tees.id}`, { sizeGuide: own }).expect(200)).body);
    expect(updated).toMatchObject({ name: 'T-shirts', sizeGuide: own });
    expect((await product('boxy-tee')).sizeGuide).toEqual(own);
    await boss.as('patch', `/admin/categories/${tees.id}`, { sizeGuide: null }).expect(200);
    expect((await product('boxy-tee')).sizeGuide).toEqual(TOPS);

    // The admin's list, and the audit trail
    const list = adminCategoryListSchema.parse((await boss.as('get', '/admin/categories').expect(200)).body);
    expect(list.map((c) => [c.name, c.productCount, c.sizeGuide?.rows.length ?? null])).toEqual([['Clothing', 0, 2], ['T-shirts', 1, null]]);
    const events = await prisma.auditEvent.findMany({ where: { action: 'category.update' }, orderBy: { id: 'asc' } });
    expect(events.map((e) => e.summary)).toEqual(['T-shirts: size guide none → 2 sizes', 'T-shirts: size guide 2 sizes → none']);

    // The fit note can be changed or cleared
    await boss.as('patch', `/admin/products/${created.id}`, { fitNote: '' }).expect(200);
    expect((await product('boxy-tee')).fitNote).toBe('');
  });

  it('refuses a chart with gaps, and only admins can change one', async () => {
    const boss = await admin();
    const shoes = categorySchema.parse((await boss.as('post', '/admin/categories', { name: 'Footwear', slug: 'footwear' }).expect(201)).body);
    const res = await boss.as('patch', `/admin/categories/${shoes.id}`, { sizeGuide: { columns: ['UK', 'EU'], rows: [['6', '40'], ['7']] } }).expect(422);
    expect(problemSchema.parse(res.body).errors).toEqual([{ path: 'sizeGuide.rows', message: 'every size needs a value in every column' }]);

    const riya = await signUp(app, 'Riya');
    await riya.as('patch', `/admin/categories/${shoes.id}`, { sizeGuide: null }).expect(403);
    await boss.as('patch', `/admin/categories/${shoes.id}`, {}).expect(422);
  });
});
