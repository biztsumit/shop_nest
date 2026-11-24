import type { NestExpressApplication } from '@nestjs/platform-express';
import { addressSchema, adminOrderSchema, orderSchema, problemSchema, startPaymentSchema, storeCreditSchema } from '@shop/shared';
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { optionsKey } from '../src/catalog/variant-options.js';
import { createTestApp } from './support/create-app.js';
import { createTestPrisma, resetDatabase } from './support/database.js';
import { EmailService } from '../src/email/email.service.js';
import { clearOutbox, waitForEmail } from './support/emails.js';
import { fakeShiprocket } from './support/fake-shiprocket.js';
import { fakeRazorpay } from './support/razorpay.js';
import { signUp, stockOf, variantOf } from './support/shopper.js';

describe('Exchanges (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;

  // A tee in sizes M (bought), L, XL (cheaper) and XXL (dearer), and a mug
  const shop = async () => {
    const m = await variantOf(prisma, 'tee', { price: 49900, stock: 10 });
    const { productId } = await prisma.productVariant.update({ where: { id: m }, data: { options: { size: 'M' }, optionsKey: optionsKey({ size: 'M' }) } });
    const size = async (name: string, price: number, stock: number) =>
      (await prisma.productVariant.create({ data: { productId, price, stock, sku: `TEE-${name}`, options: { size: name }, optionsKey: optionsKey({ size: name }) } })).id;
    return { m, l: await size('L', 49900, 3), xl: await size('XL', 39900, 5), xxl: await size('XXL', 59900, 5), mug: await variantOf(prisma, 'mug', { price: 30000 }) };
  };
  type Shop = Awaited<ReturnType<typeof shop>>;
  const admin = async () => {
    const boss = await signUp(app, 'Meera');
    await prisma.user.update({ where: { id: boss.user.id }, data: { role: 'ADMIN' } });
    return boss;
  };
  // Riya's order of two tees in M, delivered
  const delivered = async (tees: Shop, boss: Awaited<ReturnType<typeof admin>>, paymentMethod: 'ONLINE' | 'COD' = 'COD') => {
    const riya = await signUp(app, 'Riya');
    await prisma.user.update({ where: { id: riya.user.id }, data: { emailVerifiedAt: new Date() } });
    const address = addressSchema.parse((await riya.as('post', '/addresses', {
      fullName: 'Riya Rao', phone: '9876543210', line1: '4 Lake View', city: 'Pune', state: 'Maharashtra', pincode: '411001',
    }).expect(201)).body);
    await riya.as('post', '/cart/items', { variantId: tees.m, quantity: 2 }).expect(200);
    const order = orderSchema.parse((await riya.as('post', '/orders', { addressId: address.id, paymentMethod }, { 'Idempotency-Key': randomUUID() }).expect(201)).body);
    if (paymentMethod === 'ONLINE') {
      const { razorpayOrderId } = startPaymentSchema.parse((await riya.as('post', `/orders/${order.number}/payment`).expect(200)).body);
      const { payment, signature } = await fakeRazorpay.pay(razorpayOrderId);
      await riya.as('post', `/orders/${order.number}/payment/verify`, { razorpayOrderId, razorpayPaymentId: payment.id, razorpaySignature: signature }).expect(200);
    }
    await boss.as('post', `/admin/orders/${order.number}/ship`).expect(200);
    await boss.as('post', `/admin/orders/${order.number}/deliver`).expect(200);
    return { riya, order, itemId: order.items[0]!.id };
  };
  const exchange = (riya: Awaited<ReturnType<typeof signUp>>, number: string, itemId: string, replacementVariantId: string, quantity = 1) =>
    riya.as('post', `/orders/${number}/returns`, { items: [{ orderItemId: itemId, quantity, replacementVariantId }], reason: 'WRONG_SIZE', resolution: 'EXCHANGE' });
  const asked = async (...args: Parameters<typeof exchange>) => orderSchema.parse((await exchange(...args).expect(201)).body).returns[0]!;
  const backAtTheShop = async (boss: Awaited<ReturnType<typeof admin>>, returnNumber: string) => {
    await boss.as('post', `/admin/returns/${returnNumber}/approve`).expect(200);
    await boss.as('post', `/admin/returns/${returnNumber}/receive`).expect(200);
  };
  const credit = async (riya: Awaited<ReturnType<typeof signUp>>) => storeCreditSchema.parse((await riya.as('get', '/store-credit').expect(200)).body);

  beforeAll(async () => {
    app = await createTestApp();
    prisma = createTestPrisma();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await fakeRazorpay.reset();
    await fakeShiprocket.reset();
    clearOutbox(app);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('swapped for another size: its stock set aside, and once the parcel is back a replacement order paid with the refund', async () => {
    const tees = await shop();
    const boss = await admin();
    const { riya, order, itemId } = await delivered(tees, boss, 'ONLINE');

    const ret = await asked(riya, order.number, itemId, tees.l);
    expect(ret).toMatchObject({
      resolution: 'EXCHANGE',
      refundTo: 'STORE_CREDIT',
      refundAmount: 49900,
      replacementOrderNumber: null,
      items: [{ quantity: 1, replacement: { variantId: tees.l, options: { size: 'L' }, unitPrice: 49900 } }],
    });
    expect(await stockOf(prisma, tees.l)).toBe(2);   // set aside
    await waitForEmail(app, (m) => m.subject === `We've got your return request ${ret.number}` && m.text.includes('we send your replacement when'));

    await backAtTheShop(boss, ret.number);
    expect(await stockOf(prisma, tees.m)).toBe(9);   // the M back on sale
    const done = adminOrderSchema.parse((await boss.as('post', `/admin/returns/${ret.number}/refund`).expect(200)).body);
    const swapped = done.returns[0]!;
    expect(swapped).toMatchObject({ status: 'EXCHANGED', replacementOrderNumber: expect.stringMatching(/^SN\d{6}$/) });
    // The refund went to store credit, with its credit note; nothing back to the card
    expect(done.refunds).toMatchObject([{ amount: 49900, storeCredit: 49900, status: 'PROCESSED' }]);
    expect(done.creditNotes).toHaveLength(1);
    expect(done.payment).toMatchObject({ refundedAmount: 0 });

    // The replacement: paid with that store credit, free delivery, its own invoice, ready to ship
    const replacement = orderSchema.parse((await riya.as('get', `/orders/${swapped.replacementOrderNumber}`).expect(200)).body);
    expect(replacement).toMatchObject({
      status: 'PAID', total: 49900, shippingFee: 0, storeCreditUsed: 49900, exchangeFor: ret.number,
      items: [{ productName: order.items[0]!.productName, options: { size: 'L' }, unitPrice: 49900, quantity: 1, variantId: tees.l }],
      shippingAddress: { city: 'Pune', pincode: '411001' },
    });
    await riya.as('get', `/orders/${replacement.number}/invoice`).expect(200);
    expect(await stockOf(prisma, tees.l)).toBe(2);   // not taken twice
    expect(await credit(riya)).toMatchObject({ balance: 0, entries: [{ amount: -49900, kind: 'ORDER_PAYMENT', orderNumber: replacement.number }, { amount: 49900, kind: 'REFUND' }] });
    await waitForEmail(app, (m) => m.subject === `Your replacement for return ${ret.number} is on its way soon` && m.text.includes(replacement.number));
    expect(app.get(EmailService).outbox.some((m) => m.subject === `Refund for order ${order.number}`)).toBe(false);
    await boss.as('post', `/admin/orders/${replacement.number}/ship`).expect(200);

    await boss.as('post', `/admin/returns/${ret.number}/refund`).expect(409);   // once
  });

  it('a cheaper replacement leaves the difference in store credit; a dearer one, or another product, is refused', async () => {
    const tees = await shop();
    const boss = await admin();
    const { riya, order, itemId } = await delivered(tees, boss);

    const dearer = await exchange(riya, order.number, itemId, tees.xxl).expect(422);
    expect(problemSchema.parse(dearer.body).errors).toEqual([{ path: 'items.0.replacementVariantId', message: 'costs more than you paid (₹499). Return it for store credit and order the other one instead.' }]);
    const mug = await exchange(riya, order.number, itemId, tees.mug).expect(422);
    expect(problemSchema.parse(mug.body).errors).toEqual([{ path: 'items.0.replacementVariantId', message: 'is not a size or colour of this product that is on sale' }]);
    // A replacement for every item, or none
    await riya.as('post', `/orders/${order.number}/returns`, { items: [{ orderItemId: itemId, quantity: 1 }], reason: 'WRONG_SIZE', resolution: 'EXCHANGE' }).expect(422);

    const ret = await asked(riya, order.number, itemId, tees.xl);
    await backAtTheShop(boss, ret.number);
    await boss.as('post', `/admin/returns/${ret.number}/refund`).expect(200);
    expect((await credit(riya)).balance).toBe(10000);
    await waitForEmail(app, (m) => m.subject === `Your replacement for return ${ret.number} is on its way soon` && m.text.includes('The ₹100 difference is in your store credit'));
  });

  it('cancelled or rejected, the stock set aside goes back on sale; a size that sold out is refused', async () => {
    const tees = await shop();
    const boss = await admin();
    const { riya, order, itemId } = await delivered(tees, boss);

    const first = await asked(riya, order.number, itemId, tees.l, 2);
    expect(await stockOf(prisma, tees.l)).toBe(1);
    await riya.as('post', `/orders/${order.number}/returns/${first.number}/cancel`).expect(200);
    expect(await stockOf(prisma, tees.l)).toBe(3);

    const second = await asked(riya, order.number, itemId, tees.l, 2);
    expect(await stockOf(prisma, tees.l)).toBe(1);
    await boss.as('post', `/admin/returns/${second.number}/reject`, { reason: 'Worn and washed' }).expect(200);
    expect(await stockOf(prisma, tees.l)).toBe(3);

    await prisma.productVariant.update({ where: { id: tees.l }, data: { stock: 1 } });
    const res = await exchange(riya, order.number, itemId, tees.l, 2).expect(409);
    expect(problemSchema.parse(res.body).detail).toMatch(/has just sold out/);
    expect(await stockOf(prisma, tees.l)).toBe(1);
  });

  it("a replacement removed from the shop meanwhile: the exchange ends as a refund to store credit", async () => {
    const tees = await shop();
    const boss = await admin();
    const { riya, order, itemId } = await delivered(tees, boss);

    const ret = await asked(riya, order.number, itemId, tees.l);
    await prisma.productVariant.delete({ where: { id: tees.l } });
    await backAtTheShop(boss, ret.number);
    const res = await boss.as('post', `/admin/returns/${ret.number}/refund`).expect(409);
    expect(problemSchema.parse(res.body).detail).toMatch(/refunded to the customer's store credit instead/);

    const view = adminOrderSchema.parse((await boss.as('get', `/admin/orders/${order.number}`).expect(200)).body);
    expect(view.returns[0]).toMatchObject({ status: 'REFUNDED', replacementOrderNumber: null });
    expect((await credit(riya)).balance).toBe(49900);
    await waitForEmail(app, (m) => m.subject === `Refund for order ${order.number}` && m.text.includes("we couldn't send the replacement"));
  });
});
