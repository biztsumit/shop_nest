import type { NestExpressApplication } from '@nestjs/platform-express';
import { addressSchema, deliveryEstimateSchema, deliveryWindow, problemSchema } from '@shop/shared';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createTestApp } from './support/create-app.js';
import { createTestPrisma, resetDatabase } from './support/database.js';
import { fakeShiprocket } from './support/fake-shiprocket.js';
import { signUp, variantOf } from './support/shopper.js';

// The fake Shiprocket answers by PIN code (see fake-shiprocket.ts): 7xxxxx nobody delivers,
// 19xxxx no cash on delivery, anything else three couriers taking 2, 4 and 6 days.
describe('Delivery estimates (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;

  const estimate = (pincode: string) => request(app.getHttpServer()).get(`/api/delivery-estimate?pincode=${pincode}`);
  const checks = async () => (await fakeShiprocket.requests()).requests.filter((r) => r.path.includes('serviceability')).length;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = createTestPrisma();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await fakeShiprocket.reset();
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('gives a delivery window and whether cash on delivery is possible, by PIN code', async () => {
    const res = await estimate('411001').expect(200);
    expect(res.headers['cache-control']).toBe('public, max-age=1800');
    // 1 day to pack (DISPATCH_DAYS), then from the fastest courier (2 days) to the middle one (4)
    expect(deliveryEstimateSchema.parse(res.body)).toEqual({ pincode: '411001', serviceable: true, cod: true, ...deliveryWindow(new Date(), 1, 2, 4) });
    const sent = (await fakeShiprocket.requests()).requests.find((r) => r.path.includes('serviceability'));
    expect(sent).toBeDefined();

    expect(deliveryEstimateSchema.parse((await estimate('190001').expect(200)).body)).toMatchObject({ serviceable: true, cod: false });
    expect(deliveryEstimateSchema.parse((await estimate('700001').expect(200)).body)).toEqual({ pincode: '700001', serviceable: false, cod: false, earliest: null, latest: null });
    await estimate('41100').expect(422);
    await estimate('011001').expect(422);
  });

  it('asks the couriers once per PIN code, and says nothing when they can\'t be asked', async () => {
    await estimate('560001').expect(200);
    await estimate('560001').expect(200);
    expect(await checks()).toBe(1);   // the second answer was remembered

    await fakeShiprocket.setDown(true);
    expect(deliveryEstimateSchema.parse((await estimate('600001').expect(200)).body)).toEqual({ pincode: '600001', serviceable: null, cod: null, earliest: null, latest: null });
  });

  it('no cash on delivery where couriers can\'t collect cash; an outage doesn\'t stop the order', async () => {
    const order = async (pincode: string, name: string) => {
      const s = await signUp(app, name);
      await prisma.user.update({ where: { id: s.user.id }, data: { emailVerifiedAt: new Date() } });
      const address = addressSchema.parse((await s.as('post', '/addresses', {
        fullName: `${name} Rao`, phone: '9876543210', line1: '4 Lake View', city: 'Srinagar', state: 'Jammu and Kashmir', pincode,
      }).expect(201)).body);
      await s.as('post', '/cart/items', { variantId: await variantOf(prisma, `tee-${name.toLowerCase()}`, { stock: 5 }), quantity: 1 }).expect(200);
      return (paymentMethod: 'ONLINE' | 'COD') => s.as('post', '/orders', { addressId: address.id, paymentMethod }, { 'Idempotency-Key': randomUUID() });
    };

    const riya = await order('190001', 'Riya');
    const refused = await riya('COD').expect(422);
    expect(problemSchema.parse(refused.body).errors).toEqual([{ path: 'paymentMethod', message: "Couriers can't collect cash at PIN code 190001. Please pay online." }]);
    await riya('ONLINE').expect(201);

    // Shiprocket not answering: we can't tell, so the order goes ahead
    await fakeShiprocket.setDown(true);
    const kabir = await order('180001', 'Kabir');
    await kabir('COD').expect(201);
  });
});
