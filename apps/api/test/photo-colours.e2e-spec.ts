import type { NestExpressApplication } from '@nestjs/platform-express';
import { adminProductDetailSchema, cartSchema, orderSchema, problemSchema, productDetailSchema } from '@shop/shared';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createTestApp } from './support/create-app.js';
import { createTestPrisma, resetDatabase } from './support/database.js';
import { signUp } from './support/shopper.js';

describe('Photos per colour (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;

  const photo = (name: string, colour: string | null = null) => ({ url: `https://img.test/${name}.jpg`, alt: name, colour });
  const admin = async () => {
    const boss = await signUp(app, 'Meera');
    await prisma.user.update({ where: { id: boss.user.id }, data: { role: 'ADMIN' } });
    return boss;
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

  it('photos tagged by colour reach the product page, and the cart and order show the colour bought', async () => {
    const boss = await admin();
    const created = adminProductDetailSchema.parse((await boss.as('post', '/admin/products', {
      name: 'Boxy Tee', slug: 'boxy-tee', status: 'ACTIVE',
      variants: [{ options: { size: 'M', colour: 'Navy' }, price: 49900, stock: 5 }, { options: { size: 'M', colour: 'Black' }, price: 49900, stock: 5 }],
      images: [photo('main'), photo('navy', 'Navy')],
    }).expect(201)).body);
    expect(created.images.map((i) => i.colour)).toEqual([null, 'Navy']);

    // A photo for Black added later; the audit trail says how many are tagged
    await boss.as('patch', `/admin/products/${created.id}`, { images: [photo('main'), photo('navy', 'Navy'), photo('black', 'Black')] }).expect(200);
    const event = await prisma.auditEvent.findFirstOrThrow({ where: { action: 'product.update' }, orderBy: { id: 'desc' } });
    expect(event.summary).toBe('Boxy Tee: photos 2, 1 by colour → 3, 2 by colour');

    const page = productDetailSchema.parse((await request(app.getHttpServer()).get('/api/products/boxy-tee').expect(200)).body);
    expect(page.images.map((i) => [i.alt, i.colour])).toEqual([['main', null], ['navy', 'Navy'], ['black', 'Black']]);

    // In the cart and on the order: the black photo for the black tee, not the main one
    const riya = await signUp(app, 'Riya');
    await prisma.user.update({ where: { id: riya.user.id }, data: { emailVerifiedAt: new Date() } });
    const black = page.variants.find((v) => v.options.colour === 'Black')!;
    await riya.as('post', '/cart/items', { variantId: black.id, quantity: 1 }).expect(200);
    const cart = cartSchema.parse((await riya.as('get', '/cart').expect(200)).body);
    expect(cart.lines[0]!.image).toEqual({ url: 'https://img.test/black.jpg', alt: 'black' });

    const address = await riya.addAddress();
    const order = orderSchema.parse((await riya.as('post', '/orders', { addressId: address.id, paymentMethod: 'COD' }, { 'Idempotency-Key': randomUUID() }).expect(201)).body);
    expect(order.items[0]!.imageUrl).toBe('https://img.test/black.jpg');
  });

  it('a colour tag is a short name', async () => {
    const boss = await admin();
    const created = adminProductDetailSchema.parse((await boss.as('post', '/admin/products', {
      name: 'Plain Tee', slug: 'plain-tee', variants: [{ options: { size: 'M' }, price: 49900, stock: 5 }],
    }).expect(201)).body);
    const res = await boss.as('patch', `/admin/products/${created.id}`, { images: [photo('long', 'x'.repeat(51))] }).expect(422);
    expect(problemSchema.parse(res.body).errors?.[0]?.path).toBe('images.0.colour');
  });
});
