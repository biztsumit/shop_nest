import type { NestExpressApplication } from '@nestjs/platform-express';
import { addressSchema, adminOrderSchema, adminReturnSummarySchema, creditNoteSchema, orderSchema, problemSchema, startPaymentSchema } from '@shop/shared';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { z } from 'zod';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createTestApp } from './support/create-app.js';
import { createTestPrisma, resetDatabase } from './support/database.js';
import { clearOutbox, waitForEmail } from './support/emails.js';
import { FAKE_SHIPROCKET_WEBHOOK_TOKEN, fakeShiprocket } from './support/fake-shiprocket.js';
import { fakeRazorpay } from './support/razorpay.js';
import { signUp, stockOf, variantOf } from './support/shopper.js';

const PARCEL = { weightGrams: 600, lengthCm: 30, breadthCm: 25, heightCm: 6 };

describe('Returns (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;

  // A shopper whose order of 2 tees (₹499 each) and a mug (₹300) has been delivered
  const shopper = async (name = 'Riya') => {
    const s = await signUp(app, name);
    await prisma.user.update({ where: { id: s.user.id }, data: { emailVerifiedAt: new Date() } });
    const address = addressSchema.parse((await s.as('post', '/addresses', {
      fullName: `${name} Rao`, phone: '9876543210', line1: '4 Lake View', city: 'Pune', state: 'Maharashtra', pincode: '411001',
    }).expect(201)).body);
    const tee = await variantOf(prisma, `tee-${name.toLowerCase()}`, { price: 49900, stock: 10 });
    const mug = await variantOf(prisma, `mug-${name.toLowerCase()}`, { price: 30000, stock: 10 });
    await s.as('post', '/cart/items', { variantId: tee, quantity: 2 }).expect(200);
    await s.as('post', '/cart/items', { variantId: mug, quantity: 1 }).expect(200);
    return { ...s, tee, mug, addressId: address.id };
  };
  const admin = async () => {
    const boss = await signUp(app, 'Meera');
    await prisma.user.update({ where: { id: boss.user.id }, data: { role: 'ADMIN' } });
    return boss;
  };
  // Places, pays (online) or confirms (COD), ships and delivers an order
  const delivered = async (s: Awaited<ReturnType<typeof shopper>>, boss: Awaited<ReturnType<typeof admin>>, paymentMethod: 'ONLINE' | 'COD' = 'ONLINE') => {
    const order = orderSchema.parse((await s.as('post', '/orders', { addressId: s.addressId, paymentMethod }, { 'Idempotency-Key': randomUUID() }).expect(201)).body);
    if (paymentMethod === 'ONLINE') {
      const { razorpayOrderId } = startPaymentSchema.parse((await s.as('post', `/orders/${order.number}/payment`).expect(200)).body);
      const { payment, signature } = await fakeRazorpay.pay(razorpayOrderId);
      await s.as('post', `/orders/${order.number}/payment/verify`, { razorpayOrderId, razorpayPaymentId: payment.id, razorpaySignature: signature }).expect(200);
    }
    await boss.as('post', `/admin/orders/${order.number}/ship`).expect(200);
    await boss.as('post', `/admin/orders/${order.number}/deliver`).expect(200);
    const view = orderSchema.parse((await s.as('get', `/orders/${order.number}`).expect(200)).body);
    const [teeLine, mugLine] = view.items;
    return { ...view, teeLine: teeLine!, mugLine: mugLine! };
  };
  const askToReturn = (s: { as: Awaited<ReturnType<typeof shopper>>['as'] }, number: string, body: object) => s.as('post', `/orders/${number}/returns`, body);
  const returned = async (s: Awaited<ReturnType<typeof shopper>>, number: string, body: object) =>
    orderSchema.parse((await askToReturn(s, number, body).expect(201)).body).returns[0]!;
  const webhook = (body: object) => request(app.getHttpServer()).post('/api/webhooks/courier').set('x-api-key', FAKE_SHIPROCKET_WEBHOOK_TOKEN).send(body);
  const scan = (awb: string, status: string) => ({ awb, current_status: status, shipment_status: status, current_timestamp: '20 11 2036 15:30:00', scans: [] });
  const detail = (res: { body: unknown }) => problemSchema.parse(res.body).detail;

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

  it('asked for, approved, collected by the courier, received and refunded, with a credit note', async () => {
    const riya = await shopper();
    const boss = await admin();
    const order = await delivered(riya, boss);

    // One of the two tees: ₹499 back (delivery isn't refunded)
    const ret = await returned(riya, order.number, { items: [{ orderItemId: order.teeLine.id, quantity: 1 }], reason: 'WRONG_SIZE' });
    expect(ret).toMatchObject({
      number: expect.stringMatching(/^RT\d{6}$/),
      status: 'REQUESTED',
      reason: 'WRONG_SIZE',
      refundAmount: 49900,
      items: [{ orderItemId: order.teeLine.id, productName: order.teeLine.productName, quantity: 1, amount: 49900 }],
      pickup: null,
    });
    await waitForEmail(app, (m) => m.subject === `We've got your return request ${ret.number}`);

    // It waits in the admin's list of open returns
    const open = z.array(adminReturnSummarySchema).parse((await boss.as('get', '/admin/returns').expect(200)).body);
    expect(open).toMatchObject([{ number: ret.number, orderNumber: order.number, status: 'REQUESTED', itemCount: 1, refundAmount: 49900, customer: { name: 'Riya' } }]);

    await boss.as('post', `/admin/returns/${ret.number}/approve`).expect(200);
    await waitForEmail(app, (m) => m.subject === `Return ${ret.number} approved`);
    await boss.as('post', `/admin/returns/${ret.number}/approve`).expect(409);   // once

    // The courier collects from the shopper's address and brings it to the shop
    const booked = adminOrderSchema.parse((await boss.as('post', `/admin/returns/${ret.number}/pickup`, PARCEL).expect(200)).body);
    expect(booked.returnPickupEnabled).toBe(true);
    const awb = booked.returns[0]!.pickup!.awb!;
    expect(booked.returns[0]!.pickup).toMatchObject({ courierName: 'Delhivery Surface', status: 'PICKUP SCHEDULED' });
    const sent = (await fakeShiprocket.requests()).requests;
    expect(sent.find((r) => r.path.endsWith('/orders/create/return'))!.body).toMatchObject({
      order_id: ret.number, pickup_pincode: '411001', pickup_customer_name: 'Riya Rao', shipping_pincode: '560058', sub_total: 499,
      order_items: [expect.objectContaining({ units: 1, selling_price: 499 })],
    });
    expect(sent.find((r) => r.path.endsWith('/courier/assign/awb'))!.body).toMatchObject({ is_return: 1 });
    await waitForEmail(app, (m) => m.subject === `A courier is coming for return ${ret.number}`);
    // The order's own parcel is a separate thing: the return pickup isn't it
    expect(booked.shipment).toBeNull();

    // The courier's webhook: back at the shop → received, the tee back on sale
    const stock = await stockOf(prisma, riya.tee);
    await webhook(scan(awb, 'RETURN PICKED UP')).expect(200);
    await webhook(scan(awb, 'RETURN DELIVERED')).expect(200);
    const back = adminOrderSchema.parse((await boss.as('get', `/admin/orders/${order.number}`).expect(200)).body);
    expect(back.returns[0]).toMatchObject({ status: 'RECEIVED', receivedAt: expect.any(String) });
    expect(back.status).toBe('DELIVERED');   // the order stays delivered
    expect(await stockOf(prisma, riya.tee)).toBe(stock + 1);

    // The refund: through Razorpay, with a credit note against the invoice
    const refunded = adminOrderSchema.parse((await boss.as('post', `/admin/returns/${ret.number}/refund`).expect(200)).body);
    expect(refunded.returns[0]).toMatchObject({ status: 'REFUNDED', refundedAt: expect.any(String) });
    expect(refunded.refunds).toMatchObject([{ amount: 49900, reason: `Return ${ret.number}: Doesn't fit`, status: 'PROCESSED' }]);
    expect(refunded.payment).toMatchObject({ status: 'PARTIALLY_REFUNDED', refundedAmount: 49900 });
    expect(creditNoteSchema.parse((await prisma.creditNote.findFirstOrThrow()).data).totals.total).toBe(49900);
    await boss.as('post', `/admin/returns/${ret.number}/refund`).expect(409);   // once
    expect(z.array(adminReturnSummarySchema).parse((await boss.as('get', '/admin/returns').expect(200)).body)).toEqual([]);
  });

  it('only delivered orders, within 7 days, items of the order, never more than was bought', async () => {
    const riya = await shopper();
    const boss = await admin();
    const unpaid = orderSchema.parse((await riya.as('post', '/orders', { addressId: riya.addressId }, { 'Idempotency-Key': randomUUID() }).expect(201)).body);
    expect(detail(await askToReturn(riya, unpaid.number, { items: [{ orderItemId: unpaid.items[0]!.id, quantity: 1 }], reason: 'WRONG_SIZE' }).expect(409))).toMatch(/Only delivered orders/);

    await riya.as('post', '/cart/items', { variantId: riya.tee, quantity: 2 }).expect(200);
    await riya.as('post', '/cart/items', { variantId: riya.mug, quantity: 1 }).expect(200);
    const order = await delivered(riya, boss);
    const tee = order.teeLine.id;

    const bad = await askToReturn(riya, order.number, { items: [{ orderItemId: unpaid.items[0]!.id, quantity: 1 }, { orderItemId: tee, quantity: 3 }], reason: 'WRONG_SIZE' }).expect(422);
    expect(problemSchema.parse(bad.body).errors).toEqual([
      { path: 'items.0.orderItemId', message: 'is not an item of this order' },
      { path: 'items.1.quantity', message: 'only 2 can still be returned' },
    ]);
    await askToReturn(riya, order.number, { items: [{ orderItemId: tee, quantity: 1 }], reason: 'OTHER' }).expect(422);   // "something else" needs a note
    // Someone else's order: no such order
    const kabir = await shopper('Kabir');
    await askToReturn(kabir, order.number, { items: [{ orderItemId: tee, quantity: 1 }], reason: 'WRONG_SIZE' }).expect(404);

    // One open return at a time; cancelled before approval, a new one can be asked for
    const first = await returned(riya, order.number, { items: [{ orderItemId: tee, quantity: 1 }], reason: 'CHANGED_MIND' });
    expect(detail(await askToReturn(riya, order.number, { items: [{ orderItemId: order.mugLine.id, quantity: 1 }], reason: 'DAMAGED' }).expect(409))).toMatch(/already has a return in progress/);
    const cancelled = orderSchema.parse((await riya.as('post', `/orders/${order.number}/returns/${first.number}/cancel`).expect(200)).body);
    expect(cancelled.returns[0]).toMatchObject({ status: 'CANCELLED', closedAt: expect.any(String) });
    const second = await returned(riya, order.number, { items: [{ orderItemId: tee, quantity: 2 }], reason: 'DAMAGED', note: 'Both torn at the seam' });
    expect(second.note).toBe('Both torn at the seam');

    // Approved: too late to cancel. Received and refunded: those tees can't come back again.
    await boss.as('post', `/admin/returns/${second.number}/approve`).expect(200);
    await riya.as('post', `/orders/${order.number}/returns/${second.number}/cancel`).expect(409);
    await boss.as('post', `/admin/returns/${second.number}/refund`).expect(409);   // not back yet
    await boss.as('post', `/admin/returns/${second.number}/receive`).expect(200);
    await boss.as('post', `/admin/returns/${second.number}/refund`).expect(200);
    const again = await askToReturn(riya, order.number, { items: [{ orderItemId: tee, quantity: 1 }], reason: 'WRONG_SIZE' }).expect(422);
    expect(problemSchema.parse(again.body).errors).toEqual([{ path: 'items.0.quantity', message: 'was already returned' }]);
    await returned(riya, order.number, { items: [{ orderItemId: order.mugLine.id, quantity: 1 }], reason: 'DAMAGED' });

    // Delivered more than 7 days ago: too late
    const late = await shopper('Asha');
    const old = await delivered(late, boss);
    await prisma.order.update({ where: { number: old.number }, data: { deliveredAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) } });
    expect(detail(await askToReturn(late, old.number, { items: [{ orderItemId: old.teeLine.id, quantity: 1 }], reason: 'WRONG_SIZE' }).expect(409))).toMatch(/7 days after delivery/);
  });

  it('rejected with a reason the shopper is told; the list filters by status', async () => {
    const riya = await shopper();
    const boss = await admin();
    const order = await delivered(riya, boss);
    const ret = await returned(riya, order.number, { items: [{ orderItemId: order.mugLine.id, quantity: 1 }], reason: 'CHANGED_MIND' });

    await boss.as('post', `/admin/returns/${ret.number}/reject`, { reason: '' }).expect(422);
    const rejected = adminOrderSchema.parse((await boss.as('post', `/admin/returns/${ret.number}/reject`, { reason: 'Mugs used for food can\'t be returned' }).expect(200)).body);
    expect(rejected.returns[0]).toMatchObject({ status: 'REJECTED', rejectionReason: 'Mugs used for food can\'t be returned', closedAt: expect.any(String) });
    const email = await waitForEmail(app, (m) => m.subject === `About your return ${ret.number}`);
    expect(email.text).toContain('Mugs used for food');
    await boss.as('post', `/admin/returns/${ret.number}/approve`).expect(409);

    expect(z.array(adminReturnSummarySchema).parse((await boss.as('get', '/admin/returns').expect(200)).body)).toEqual([]);
    expect(z.array(adminReturnSummarySchema).parse((await boss.as('get', '/admin/returns?status=REJECTED').expect(200)).body)).toHaveLength(1);
    // A rejected return doesn't use the items up: they can be asked for again
    await returned(riya, order.number, { items: [{ orderItemId: order.mugLine.id, quantity: 1 }], reason: 'DAMAGED' });
  });

  it('cash on delivery: received by hand, refunded with how the shop paid it back; one refund for two clicks', async () => {
    const riya = await shopper();
    const boss = await admin();
    const order = await delivered(riya, boss, 'COD');
    const ret = await returned(riya, order.number, { items: [{ orderItemId: order.teeLine.id, quantity: 2 }], reason: 'NOT_AS_DESCRIBED' });
    await boss.as('post', `/admin/returns/${ret.number}/approve`).expect(200);
    await boss.as('post', `/admin/returns/${ret.number}/receive`).expect(200);   // brought back another way

    const noReference = await boss.as('post', `/admin/returns/${ret.number}/refund`).expect(422);
    expect(problemSchema.parse(noReference.body).errors?.[0]?.path).toBe('reference');
    // A failed refund leaves the return ready to be refunded again
    expect((await prisma.returnRequest.findFirstOrThrow()).refundingAt).toBeNull();

    const [a, b] = await Promise.all([
      boss.as('post', `/admin/returns/${ret.number}/refund`, { reference: 'UPI 412345678901' }),
      boss.as('post', `/admin/returns/${ret.number}/refund`, { reference: 'UPI 412345678901' }),
    ]);
    expect([a.status, b.status].sort((x, y) => x - y)).toEqual([200, 409]);
    const refunds = await prisma.refund.findMany();
    expect(refunds).toMatchObject([{ amount: 99800, reference: 'UPI 412345678901', status: 'PROCESSED' }]);
    expect(await prisma.creditNote.count()).toBe(1);
  });
});
