import type { NestExpressApplication } from '@nestjs/platform-express';
import { categorySchema, problemSchema, productSummarySchema } from '@shop/shared';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createTestApp } from './support/create-app.js';
import { createTestPrisma, resetDatabase } from './support/database.js';
import { signUp } from './support/shopper.js';

describe('Recommendations (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;

  const cards = (path: string) =>
    request(app.getHttpServer()).get(`/api${path}`).expect(200).then((r) => productSummarySchema.array().parse(r.body).map((p) => p.slug));

  // Clothing › T-shirts and Hoodies; Home. Prices in rupees.
  const shop = async () => {
    const boss = await signUp(app, 'Meera');
    await prisma.user.update({ where: { id: boss.user.id }, data: { role: 'ADMIN' } });
    const category = async (name: string, parentId: string | null = null) =>
      categorySchema.parse((await boss.as('post', '/admin/categories', { name, slug: name.toLowerCase(), parentId }).expect(201)).body).id;
    const product = (slug: string, categoryId: string, rupees: number, { stock = 5, status = 'ACTIVE' } = {}) =>
      boss.as('post', '/admin/products', { name: slug, slug, status, categoryId, variants: [{ options: { size: 'M' }, price: rupees * 100, stock }] }).expect(201);
    const clothing = await category('Clothing');
    const tees = await category('Tees', clothing);
    const hoodies = await category('Hoodies', clothing);
    const home = await category('Home');
    await product('tee-500', tees, 500);
    await product('tee-450', tees, 450);
    await product('tee-900', tees, 900);
    await product('tee-sold-out', tees, 500, { stock: 0 });
    await product('tee-draft', tees, 500, { status: 'DRAFT' });
    await product('hoodie-600', hoodies, 600);
    await product('hoodie-2000', hoodies, 2000);
    await product('mug-500', home, 500);
  };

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

  it('suggests the same category first, then the rest of the family, closest in price, in stock only', async () => {
    await shop();
    // Other tees (nearest price first), then hoodies; never the mug, the sold-out tee or the draft
    expect(await cards('/products/tee-500/similar')).toEqual(['tee-450', 'tee-900', 'hoodie-600', 'hoodie-2000']);
    expect(await cards('/products/hoodie-600/similar')).toEqual(['hoodie-2000', 'tee-500', 'tee-450', 'tee-900']);
    // A top-level category is its own family
    expect(await cards('/products/mug-500/similar')).toEqual([]);
    await request(app.getHttpServer()).get('/api/products/tee-draft/similar').expect(404);
  });

  it('looks up recently viewed products in the order asked, leaving out what is no longer on sale', async () => {
    await shop();
    expect(await cards('/products/lookup?slugs=mug-500,tee-draft,gone,hoodie-600,mug-500')).toEqual(['mug-500', 'hoodie-600']);
    // Sold out is still shown: the shopper did look at it
    expect(await cards('/products/lookup?slugs=tee-sold-out')).toEqual(['tee-sold-out']);

    const res = await request(app.getHttpServer()).get('/api/products/lookup?slugs=').expect(422);
    expect(problemSchema.parse(res.body).errors?.[0]?.path).toBe('slugs');
    const many = Array.from({ length: 13 }, (_, i) => `p-${i}`).join(',');
    await request(app.getHttpServer()).get(`/api/products/lookup?slugs=${many}`).expect(422);
  });
});
