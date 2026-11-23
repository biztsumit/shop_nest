import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  addressSchema,
  adminOrderSchema,
  orderSchema,
  problemSchema,
  quoteResultSchema,
  refundSchema,
  startPaymentSchema,
  storeCreditSchema,
} from '@shop/shared';
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { OrdersService } from '../src/orders/orders.service.js';
import { createTestApp } from './support/create-app.js';
import { createTestPrisma, resetDatabase } from './support/database.js';
import { clearOutbox, waitForEmail } from './support/emails.js';
import { fakeShiprocket } from './support/fake-shiprocket.js';
import { fakeRazorpay } from './support/razorpay.js';
import { signUp, variantOf } from './support/shopper.js';

describe('Store credit (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;

  // A shopper with a tee (₹499) and a mug (₹300) in the shop
  const shopper = async (name = 'Riya') => {
    const s = await signUp(app, name);
    await prisma.user.update({ where: { id: s.user.id }, data: { emailVerifiedAt: new Date() } });
    const address = addressSchema.parse((await s.as('post', '/addresses', {
      fullName: `${name} Rao`, phone: '9876543210', line1: '4 Lake View', city: 'Pune', state: 'Maharashtra', pincode: '411001',
    }).expect(201)).body);
    const tee = await variantOf(prisma, `tee-${name.toLowerCase()}`, { price: 49900, stock: 20 });
    const mug = await variantOf(prisma, `mug-${name.toLowerCase()}`, { price: 30000, stock: 20 });
    const add = (variantId: string, quantity = 1) => s.as('post', '/cart/items', { variantId, quantity }).expect(200);
    return { ...s, tee, mug, add, addressId: address.id };
  };
  type Shopper = Awaited<ReturnType<typeof shopper>>;
  const admin = async () => {
    const boss = await signUp(app, 'Meera');
    await prisma.user.update({ where: { id: boss.user.id }, data: { role: 'ADMIN' } });
    return boss;
  };
  type Admin = Awaited<ReturnType<typeof admin>>;

  const place = async (s: Shopper, body: object = {}) =>
    orderSchema.parse((await s.as('post', '/orders', { addressId: s.addressId, ...body }, { 'Idempotency-Key': randomUUID() }).expect(201)).body);
  const pay = async (s: Shopper, number: string) => {
    const start = startPaymentSchema.parse((await s.as('post', `/orders/${number}/payment`).expect(200)).body);
    const { payment, signature } = await fakeRazorpay.pay(start.razorpayOrderId);
    await s.as('post', `/orders/${number}/payment/verify`, { razorpayOrderId: start.razorpayOrderId, razorpayPaymentId: payment.id, razorpaySignature: signature }).expect(200);
    return start;
  };
  const balance = async (s: Shopper) => storeCreditSchema.parse((await s.as('get', '/store-credit').expect(200)).body);
  const refund = async (boss: Admin, number: string, body: object) =>
    refundSchema.parse((await boss.as('post', `/admin/orders/${number}/refunds`, { reason: 'Goodwill', ...body }).expect(201)).body);
  // A delivered cash-on-delivery order (mugs), refunded to store credit: the shopper has `amount`
  const withCredit = async (s: Shopper, boss: Admin, amount: number) => {
    await s.add(s.mug, 2);
    const order = await place(s, { paymentMethod: 'COD' });
    await boss.as('post', `/admin/orders/${order.number}/ship`).expect(200);
    await boss.as('post', `/admin/orders/${order.number}/deliver`).expect(200);
    await refund(boss, order.number, { amount, to: 'STORE_CREDIT' });
    return order;
  };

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

  it('a refund to store credit arrives at once, with a credit note, and pays for the next order', async () => {
    const riya = await shopper();
    const boss = await admin();
    await riya.add(riya.mug, 2);
    const first = await place(riya, { paymentMethod: 'COD' });
    await boss.as('post', `/admin/orders/${first.number}/ship`).expect(200);
    await boss.as('post', `/admin/orders/${first.number}/deliver`).expect(200);

    // No reference needed: the money stays in the shop
    const given = await refund(boss, first.number, { amount: 30000, to: 'STORE_CREDIT' });
    expect(given).toMatchObject({ amount: 30000, storeCredit: 30000, status: 'PROCESSED', reference: null });
    await waitForEmail(app, (m) => m.subject === `Refund for order ${first.number}` && m.text.includes("It's in your store credit now"));
    expect(await balance(riya)).toMatchObject({ balance: 30000, entries: [{ amount: 30000, balanceAfter: 30000, kind: 'REFUND', orderNumber: first.number }] });
    const view = adminOrderSchema.parse((await boss.as('get', `/admin/orders/${first.number}`).expect(200)).body);
    expect(view.creditNotes).toHaveLength(1);

    // A reference is for money paid back outside the shop
    const res = await boss.as('post', `/admin/orders/${first.number}/refunds`, { reason: 'x', amount: 100, to: 'STORE_CREDIT', reference: 'UPI-1' }).expect(422);
    expect(problemSchema.parse(res.body).errors).toEqual([{ path: 'reference', message: "isn't needed for a refund to store credit" }]);

    // The next order: a tee (₹499 + ₹49 delivery). ₹300 of store credit, ₹248 online.
    await riya.add(riya.tee);
    const quote = quoteResultSchema.parse((await riya.as('post', '/orders/quote', { useStoreCredit: true }).expect(200)).body);
    expect(quote).toMatchObject({ total: 54800, storeCredit: { balance: 30000, applied: 30000 }, amountDue: 24800 });
    const second = await place(riya, { useStoreCredit: true, expectedTotal: 54800 });
    expect(second).toMatchObject({ status: 'PENDING_PAYMENT', total: 54800, storeCreditUsed: 30000 });
    const start = await pay(riya, second.number);
    expect(start.amount).toBe(24800);
    expect(orderSchema.parse((await riya.as('get', `/orders/${second.number}`).expect(200)).body).status).toBe('PAID');
    expect(await balance(riya)).toMatchObject({
      balance: 0,
      entries: [{ amount: -30000, balanceAfter: 0, kind: 'ORDER_PAYMENT', orderNumber: second.number }, { kind: 'REFUND' }],
    });
  });

  it('an order paid entirely with store credit is paid at once; refunded, it all goes back to store credit', async () => {
    const riya = await shopper();
    const boss = await admin();
    await withCredit(riya, boss, 60000);

    await riya.add(riya.tee);
    const order = await place(riya, { useStoreCredit: true });
    expect(order).toMatchObject({ status: 'PAID', total: 54800, storeCreditUsed: 54800, paidAt: expect.any(String), expiresAt: null });
    await waitForEmail(app, (m) => m.subject === `Order ${order.number} confirmed`);
    await riya.as('get', `/orders/${order.number}/invoice`).expect(200);   // invoiced, like any paid order
    await riya.as('post', `/orders/${order.number}/payment`).expect(409);   // nothing to pay
    expect((await balance(riya)).balance).toBe(5200);

    // "Back to the original payment" = back to store credit: that's how it was paid
    const back = await refund(boss, order.number, { to: 'ORIGINAL', restock: true });
    expect(back).toMatchObject({ amount: 54800, storeCredit: 54800, status: 'PROCESSED' });
    expect((await balance(riya)).balance).toBe(60000);
    const view = adminOrderSchema.parse((await boss.as('get', `/admin/orders/${order.number}`).expect(200)).body);
    expect(view).toMatchObject({ status: 'REFUNDED', payment: null, creditNotes: [{ amount: 54800 }] });
    await boss.as('post', `/admin/orders/${order.number}/refunds`, { reason: 'again' }).expect(409);
  });

  it('a refund of an order paid partly with store credit: the card gets what it paid, store credit the rest', async () => {
    const riya = await shopper();
    const boss = await admin();
    await withCredit(riya, boss, 30000);

    await riya.add(riya.tee);
    const order = await place(riya, { useStoreCredit: true });
    await pay(riya, order.number);   // ₹248 online

    const back = await refund(boss, order.number, {});
    expect(back).toMatchObject({ amount: 54800, storeCredit: 30000, status: 'PROCESSED' });
    const [payment] = await fakeRazorpay.payments();
    expect(payment!.amount_refunded).toBe(24800);
    expect((await balance(riya)).balance).toBe(30000);
    const view = adminOrderSchema.parse((await boss.as('get', `/admin/orders/${order.number}`).expect(200)).body);
    expect(view).toMatchObject({ status: 'REFUNDED', payment: { status: 'REFUNDED', amount: 24800, refundedAmount: 24800 } });
    await waitForEmail(app, (m) => m.subject === `Refund for order ${order.number}` && m.text.includes('₹300 you paid with store credit is back'));
  });

  it('a return refunded to store credit, as the shopper asked', async () => {
    const riya = await shopper();
    const boss = await admin();
    await riya.add(riya.tee);
    const order = await place(riya);
    await pay(riya, order.number);
    await boss.as('post', `/admin/orders/${order.number}/ship`).expect(200);
    await boss.as('post', `/admin/orders/${order.number}/deliver`).expect(200);

    const asked = orderSchema.parse((await riya.as('post', `/orders/${order.number}/returns`, {
      items: [{ orderItemId: order.items[0]!.id, quantity: 1 }], reason: 'WRONG_SIZE', refundTo: 'STORE_CREDIT',
    }).expect(201)).body).returns[0]!;
    expect(asked).toMatchObject({ refundTo: 'STORE_CREDIT', refundAmount: 49900 });
    await boss.as('post', `/admin/returns/${asked.number}/approve`).expect(200);
    await boss.as('post', `/admin/returns/${asked.number}/receive`).expect(200);
    await boss.as('post', `/admin/returns/${asked.number}/refund`).expect(200);

    expect((await balance(riya)).balance).toBe(49900);
    const view = adminOrderSchema.parse((await boss.as('get', `/admin/orders/${order.number}`).expect(200)).body);
    expect(view.refunds).toMatchObject([{ amount: 49900, storeCredit: 49900 }]);
    expect(view.payment).toMatchObject({ refundedAmount: 0 });   // nothing went back to the card
    expect(view.returns[0]).toMatchObject({ status: 'REFUNDED' });
  });

  it('an unpaid order gives its store credit back; a late payment spends it again', async () => {
    const riya = await shopper();
    const boss = await admin();
    await withCredit(riya, boss, 30000);

    // Cancelled before paying
    await riya.add(riya.tee);
    const cancelled = await place(riya, { useStoreCredit: true });
    expect((await balance(riya)).balance).toBe(0);
    await riya.as('post', `/orders/${cancelled.number}/cancel`).expect(200);
    expect(await balance(riya)).toMatchObject({ balance: 30000, entries: [{ amount: 30000, kind: 'ORDER_RELEASED', orderNumber: cancelled.number }, {}, {}] });

    // Not paid in time, then paid after all: the stock and the credit are still there, so the
    // order goes ahead and spends the credit again
    await riya.add(riya.tee);
    const late = await place(riya, { useStoreCredit: true });
    const start = startPaymentSchema.parse((await riya.as('post', `/orders/${late.number}/payment`).expect(200)).body);
    expect(await app.get(OrdersService).expireOverdue(new Date(Date.now() + 365 * 86_400_000))).toBe(1);
    expect((await balance(riya)).balance).toBe(30000);
    const { payment, signature } = await fakeRazorpay.pay(start.razorpayOrderId);
    await riya.as('post', `/orders/${late.number}/payment/verify`, { razorpayOrderId: start.razorpayOrderId, razorpayPaymentId: payment.id, razorpaySignature: signature }).expect(200);
    expect(orderSchema.parse((await riya.as('get', `/orders/${late.number}`).expect(200)).body).status).toBe('PAID');
    expect((await balance(riya)).balance).toBe(0);
  });

  it("store credit isn't for cash on delivery", async () => {
    const riya = await shopper();
    const boss = await admin();
    await withCredit(riya, boss, 30000);
    await riya.add(riya.tee);
    const quote = quoteResultSchema.parse((await riya.as('post', '/orders/quote', { useStoreCredit: true, paymentMethod: 'COD' }).expect(200)).body);
    expect(quote).toMatchObject({ storeCredit: { balance: 30000, applied: 0 }, amountDue: quote.total });
    const res = await riya.as('post', '/orders', { addressId: riya.addressId, paymentMethod: 'COD', useStoreCredit: true }, { 'Idempotency-Key': randomUUID() }).expect(422);
    expect(problemSchema.parse(res.body).errors).toEqual([{ path: 'useStoreCredit', message: "Store credit can't be used with cash on delivery. Please pay online." }]);
    expect((await balance(riya)).balance).toBe(30000);
  });
});
