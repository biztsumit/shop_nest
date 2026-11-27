import type { NestExpressApplication } from '@nestjs/platform-express';
import { addressSchema, adminOrderSchema, invoiceSchema, lastBusinessSchema, orderSchema, problemSchema } from '@shop/shared';
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createTestApp } from './support/create-app.js';
import { createTestPrisma, resetDatabase } from './support/database.js';
import { signUp, variantOf } from './support/shopper.js';

describe('Business buyers: GSTIN on the invoice (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;

  const ACME = { gstin: '27AAPFU0939F1ZV', name: 'Acme Traders Pvt Ltd' };   // a Maharashtra GSTIN

  // Riya, with a tee in the cart and an address in Pune (Maharashtra) and one in Mysuru (Karnataka)
  const shopper = async () => {
    const riya = await signUp(app, 'Riya');
    await prisma.user.update({ where: { id: riya.user.id }, data: { emailVerifiedAt: new Date() } });
    const address = async (city: string, state: string) =>
      addressSchema.parse((await riya.as('post', '/addresses', { fullName: 'Riya Rao', phone: '9876543210', line1: '4 Lake View', city, state, pincode: '411001' }).expect(201)).body);
    const pune = await address('Pune', 'Maharashtra');
    const mysuru = await address('Mysuru', 'Karnataka');
    const variantId = await variantOf(prisma, 'classic-tee', { price: 49900, stock: 10 });
    const fill = () => riya.as('post', '/cart/items', { variantId, quantity: 1 }).expect(200);
    await fill();
    const place = (addressId: string, business: object | null) =>
      riya.as('post', '/orders', { addressId, paymentMethod: 'COD', business }, { 'Idempotency-Key': randomUUID() });
    const lastBusiness = async () => lastBusinessSchema.parse((await riya.as('get', '/orders/last-business').expect(200)).body).business;
    return { ...riya, pune, mysuru, fill, place, lastBusiness };
  };
  // The invoice is issued when a COD order is delivered
  const deliver = async (number: string) => {
    const boss = await signUp(app, 'Meera');
    await prisma.user.update({ where: { id: boss.user.id }, data: { role: 'ADMIN' } });
    await boss.as('post', `/admin/orders/${number}/ship`).expect(200);
    await boss.as('post', `/admin/orders/${number}/deliver`).expect(200);
    const order = adminOrderSchema.parse((await boss.as('get', `/admin/orders/${number}`).expect(200)).body);
    return { order, invoice: invoiceSchema.parse((await prisma.invoice.findFirstOrThrow({ where: { order: { number } } })).data) };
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

  it("names the business and its GSTIN on the invoice, and remembers it for next time", async () => {
    const riya = await shopper();
    expect(await riya.lastBusiness()).toBeNull();

    // Typed in small letters with a space: kept in capitals
    const placed = orderSchema.parse((await riya.place(riya.pune.id, { gstin: '27aapfu 0939f1zv', name: ACME.name }).expect(201)).body);
    expect(placed.business).toEqual(ACME);

    const { order, invoice } = await deliver(placed.number);
    expect(order.business).toEqual(ACME);   // the admin sees it too
    expect(invoice.buyer).toEqual({
      name: ACME.name,
      gstin: ACME.gstin,
      address: ['Attn: Riya Rao', '4 Lake View', 'Pune 411001'],
      state: 'Maharashtra',
      stateCode: '27',
    });
    expect(invoice.interState).toBe(true);   // the test shop is in Karnataka: IGST
    expect(await riya.lastBusiness()).toEqual(ACME);
  });

  it('refuses a GSTIN from another state than the delivery address, and a mistyped one', async () => {
    const riya = await shopper();
    const elsewhere = await riya.place(riya.mysuru.id, ACME).expect(422);
    expect(problemSchema.parse(elsewhere.body).errors).toEqual([{
      path: 'business.gstin',
      message: 'This GSTIN is registered in Maharashtra. Choose a delivery address in Maharashtra to claim the tax credit, or leave the GSTIN out.',
    }]);
    const typo = await riya.place(riya.pune.id, { ...ACME, gstin: '27AAPFU0939F1ZW' }).expect(422);
    expect(problemSchema.parse(typo.body).errors?.[0]?.path).toBe('business.gstin');
    await riya.place(riya.pune.id, { gstin: ACME.gstin, name: '' }).expect(422);
    expect(await prisma.order.count()).toBe(0);   // nothing placed, the cart is still full

    // A personal order: no GSTIN anywhere
    const personal = orderSchema.parse((await riya.place(riya.mysuru.id, null).expect(201)).body);
    expect(personal.business).toBeNull();
    const { invoice } = await deliver(personal.number);
    expect(invoice.buyer).toMatchObject({ name: 'Riya Rao', gstin: null, address: ['4 Lake View', 'Mysuru 411001'] });
  });
});
