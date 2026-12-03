import type { NestExpressApplication } from '@nestjs/platform-express';
import { adminProductDetailSchema } from '@shop/shared';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { AdminReportsService } from '../src/admin/admin-reports.service.js';
import { LowStockService } from '../src/stock-alerts/low-stock.service.js';
import { createTestApp } from './support/create-app.js';
import { catalogFixtures } from './support/catalog-fixtures.js';
import { createTestPrisma, resetDatabase } from './support/database.js';
import { EmailService } from '../src/email/email.service.js';
import { clearOutbox, waitForEmail } from './support/emails.js';
import { signUp, variantOf } from './support/shopper.js';

describe('Low-stock alerts (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  // The scheduled job's work, run when the test says so (schedules are off in tests)
  const runJob = () => app.get(LowStockService).notifyLowStock();
  const setStock = (variantId: string, stock: number) => prisma.productVariant.update({ where: { id: variantId }, data: { stock } });
  // Emails go out a moment later (a background job): waits until there are `count` of them
  const lowStockEmails = async (count = 1) => {
    const all = () => app.get(EmailService).outbox.filter((m) => m.subject.startsWith('Running low'));
    await waitForEmail(app, () => all().length >= count);
    return all();
  };

  const admin = async (name: string, confirmed = true) => {
    const a = await signUp(app, name);
    await prisma.user.update({ where: { id: a.user.id }, data: { role: 'ADMIN', emailVerifiedAt: confirmed ? new Date() : null } });
    return a;
  };

  beforeAll(async () => {
    app = await createTestApp();
    prisma = createTestPrisma();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    clearOutbox(app);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('admins get ONE email when a variant falls to its line, and another only after a restock', async () => {
    await admin('Meera');
    await admin('Arjun', false);   // email not confirmed: not sent to
    const tee = await variantOf(prisma, 'classic-tee', { stock: 20 });
    await variantOf(prisma, 'plenty-tee', { stock: 50 });

    expect(await runJob()).toBe(0);
    await setStock(tee, 5);   // the default line: 5 or fewer
    expect(await runJob()).toBe(1);
    const [email] = await lowStockEmails();
    expect(email).toMatchObject({ to: 'meera@example.com', subject: 'Running low: Classic Tee' });
    expect(email!.text).toContain('- Classic Tee: 5 left');
    expect(email!.text).toContain('/admin');

    await setStock(tee, 0);   // lower still: already told
    expect(await runJob()).toBe(0);

    await setStock(tee, 30);   // restocked: the next fall is news again
    expect(await runJob()).toBe(0);
    await setStock(tee, 2);
    expect(await runJob()).toBe(1);
    expect(await lowStockEmails(2)).toHaveLength(2);   // (Meera's only: Arjun's email isn't confirmed)
  });

  it("each variant has its own line; drafts and archived products don't count; one email for several", async () => {
    await admin('Meera');
    const shop = catalogFixtures(prisma);
    await shop.product('wool-beanie', { variants: [{ price: 59900, stock: 9, options: { colour: 'Grey' } }, { price: 59900, stock: 0, options: { colour: 'Red' } }] });
    await prisma.productVariant.updateMany({ where: { product: { slug: 'wool-beanie' }, options: { equals: { colour: 'Grey' } } }, data: { lowStockAt: 10 } });
    await shop.product('draft-cap', { status: 'DRAFT', variants: [{ price: 49900, stock: 0 }] });
    await shop.product('old-mug', { status: 'ARCHIVED', variants: [{ price: 49900, stock: 0 }] });

    expect(await runJob()).toBe(2);
    const [email] = await lowStockEmails();
    expect(email!.subject).toBe('Running low: 2 products');
    expect(email!.text).toContain('- Wool Beanie (Red): sold out\n- Wool Beanie (Grey): 9 left');

    // The dashboard uses the same lines
    const report = await app.get(AdminReportsService).sales({ days: 30 });
    expect(report.lowStock.map((v) => [v.options.colour, v.stock, v.lowStockAt])).toEqual([['Red', 0, 5], ['Grey', 9, 10]]);
    expect(report.lowStockCount).toBe(2);
  });

  it('with no admin to tell, nothing is marked as sent', async () => {
    const tee = await variantOf(prisma, 'classic-tee', { stock: 1 });
    expect(await runJob()).toBe(0);
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: tee } })).lowStockAlertedAt).toBeNull();
    await admin('Meera');
    expect(await runJob()).toBe(1);
  });

  it('the admin sets the line per variant, in the product editor', async () => {
    const meera = await admin('Meera');
    const tee = await variantOf(prisma, 'classic-tee', { stock: 8 });
    const res = await meera.as('patch', `/admin/variants/${tee}`, { lowStockAt: 10 }).expect(200);
    expect(adminProductDetailSchema.parse(res.body).variants[0]).toMatchObject({ stock: 8, lowStockAt: 10 });
    await meera.as('patch', `/admin/variants/${tee}`, { lowStockAt: -1 }).expect(422);
    expect(await prisma.auditEvent.findFirst({ where: { action: 'variant.update' } })).toMatchObject({ summary: 'Classic Tee (the only variant): low-stock warning at 5 → 10' });
    expect(await runJob()).toBe(1);
  });
});
