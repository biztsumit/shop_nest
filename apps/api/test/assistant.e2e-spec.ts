import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { assistantMissListSchema, assistantReplySchema, orderSchema, problemSchema, type AssistantReply } from '@shop/shared';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { catalogFixtures } from './support/catalog-fixtures.js';
import { createTestApp } from './support/create-app.js';
import { createTestPrisma, resetDatabase } from './support/database.js';
import { signUp } from './support/shopper.js';

// The storefront's chat: plain rules over the real catalog. One shop for all the tests (the
// assistant keeps the shop's colour and size names for a few minutes).
describe('Shop assistant (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;

  // A guest, from an address of their own (the chat allows 30 messages a minute per address)
  let guests = 0;
  const ask = async (message: string): Promise<AssistantReply> => {
    const ip = `198.19.0.${(++guests % 250) + 1}`;   // reserved for testing, apart from signUp's
    const res = await request(app.getHttpServer()).post('/api/assistant/messages').set('X-Forwarded-For', ip).send({ message }).expect(200);
    return assistantReplySchema.parse(res.body);
  };
  const slugs = (reply: AssistantReply) => reply.products.map((p) => p.slug).sort();

  beforeAll(async () => {
    app = await createTestApp();
    prisma = createTestPrisma();
    await resetDatabase(prisma);
    const make = catalogFixtures(prisma);
    const clothing = await make.category('clothing');
    const home = await make.category('home');
    await make.product('cotton-kurta', { categoryId: clothing.id, variants: [{ price: 149900, options: { colour: 'Maroon', size: 'M' } }, { price: 149900, options: { colour: 'Maroon', size: 'L' } }] });
    await make.product('silk-kurta', { categoryId: clothing.id, variants: [{ price: 349900, compareAtPrice: 399900, options: { colour: 'Navy', size: 'L' } }] });
    await make.product('black-hoodie', { categoryId: clothing.id, variants: [{ price: 199900, options: { colour: 'Black', size: 'XL' } }] });
    await make.product('sold-out-shawl', { categoryId: clothing.id, variants: [{ price: 99900, stock: 0 }] });
    await make.product('throw-blanket', { categoryId: home.id, variants: [{ price: 129900 }] });
    await make.product('draft-kurta', { status: 'DRAFT', categoryId: clothing.id });
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('a search with a price: only what fits, said back, with a link to the same on the products page', async () => {
    const reply = await ask('I want a kurta under ₹2,000');
    expect(slugs(reply)).toEqual(['cotton-kurta']);
    expect(reply.text).toBe("Here's what I found for kurta under ₹2,000:");
    expect(reply.link).toEqual({ label: 'Open on the products page', href: '/products?search=kurta&maxPrice=2000' });
    expect(reply.quickReplies).toEqual(['kurta under ₹2,000, cheapest first', 'kurta under ₹2,000, on sale', 'kurta under ₹2,000, best rated first']);
  });

  it('colour, size and sale come from the shop\'s own names; drafts never show', async () => {
    expect(slugs(await ask('navy kurta size L'))).toEqual(['silk-kurta']);
    expect(slugs(await ask('kurtas on sale'))).toEqual(['silk-kurta']);
    expect(slugs(await ask('black xl'))).toEqual(['black-hoodie']);
    expect(slugs(await ask('kurta'))).toEqual(['cotton-kurta', 'silk-kurta']);
  });

  it('a typo is corrected, and it says so', async () => {
    const reply = await ask('hoddie');
    expect(slugs(reply)).toEqual(['black-hoodie']);
    expect(reply.text).toBe(`Here's what I found for hoddie (I searched for "hoodie"):`);
    expect(reply.link?.href).toBe('/products?search=hoodie');
  });

  it('nothing fits: loosens one step at a time, and says what it dropped', async () => {
    expect((await ask('shawl')).text).toBe('Everything I found for shawl is out of stock right now:');

    const oneWord = await ask('kurta for wedding');
    expect(slugs(oneWord)).toEqual(['cotton-kurta', 'silk-kurta']);
    expect(oneWord.text).toBe(`Nothing matched all of "kurta wedding", so here's what I found for kurta:`);

    const noFilters = await ask('blanket under 500');
    expect(slugs(noFilters)).toEqual(['throw-blanket']);
    expect(noFilters.text).toBe("I couldn't find anything for blanket under ₹500. Here's what I found for blanket without those filters:");
  });

  it('nothing at all: says so, with the biggest categories as buttons', async () => {
    const reply = await ask('telescope');
    expect(reply.products).toEqual([]);
    expect(reply.text).toBe("Sorry, I couldn't find anything for telescope. Try other words, or pick one:");
    expect(reply.quickReplies).toEqual(['clothing', 'home', "What's on sale?"]);
  });

  it('greetings, help and orders get words and buttons, not a search', async () => {
    expect((await ask('hello')).quickReplies).toContain('clothing');
    expect((await ask('help')).products).toEqual([]);
    expect((await ask('where is my order SN000173')).link?.label).toBe('Log in');
  });

  describe('adding to the cart', () => {
    const variantOf = async (slug: string, size?: string) => {
      const variants = await prisma.productVariant.findMany({ where: { product: { slug } } });
      return variants.find((v) => !size || (v.options as Record<string, string>).size === size)!.id;
    };

    it('one product with one variant: the reply says to add it', async () => {
      const reply = await ask('add the throw blanket to my cart');
      expect(reply.text).toBe('Adding Throw Blanket to your cart…');
      expect(reply.addToCart).toEqual({ slug: 'throw-blanket', variantId: await variantOf('throw-blanket') });
    });

    it('sizes to choose from: asks which, with buttons that add that one', async () => {
      const which = await ask('add cotton kurta');
      expect(which.addToCart).toBeNull();
      expect(which.text).toBe('Cotton Kurta is in stock in Maroon / M, Maroon / L. Which one?');
      expect(which.quickReplies).toEqual(['add cotton kurta maroon size M', 'add cotton kurta maroon size L']);

      const added = await ask(which.quickReplies[1]!);
      expect(added.text).toBe('Adding Cotton Kurta (Maroon / L) to your cart…');
      expect(added.addToCart).toEqual({ slug: 'cotton-kurta', variantId: await variantOf('cotton-kurta', 'L') });
    });

    it("a size it doesn't have: says so and offers the ones in stock", async () => {
      const reply = await ask('add cotton kurta size XL to cart');
      expect(reply.addToCart).toBeNull();
      expect(reply.text).toBe("Cotton Kurta isn't in stock in size XL. It is in Maroon / M, Maroon / L:");
    });

    it('several products, sold out, or no product named: nothing is added', async () => {
      const several = await ask('add kurta');
      expect(slugs(several)).toEqual(['cotton-kurta', 'silk-kurta']);
      expect(several.text).toBe("Here's what I found for kurta. Tap Add on the one you want:");
      expect(several.addToCart).toBeNull();

      expect((await ask('add shawl')).text).toBe('Sorry, Sold Out Shawl is sold out right now.');
      expect((await ask('please add to cart')).text).toMatch(/^Which product\?/);
    });

    it("a search remembers the colour and size asked for, for the products' Add buttons", async () => {
      expect((await ask('navy kurta size L')).pick).toEqual({ colour: 'Navy', size: 'L' });
    });
  });

  describe('orders and the shop\'s rules', () => {
    // A shopper with one cash-on-delivery order of the blanket (confirmed, not shipped yet)
    const withOrder = async (name: string) => {
      const s = await signUp(app, name);
      await prisma.user.update({ where: { id: s.user.id }, data: { emailVerifiedAt: new Date() } });
      const address = await s.addAddress();
      const blanket = await prisma.productVariant.findFirstOrThrow({ where: { product: { slug: 'throw-blanket' } } });
      await s.as('post', '/cart/items', { variantId: blanket.id, quantity: 2 }).expect(200);
      const order = orderSchema.parse((await s.as('post', '/orders', { addressId: address.id, paymentMethod: 'COD' }, { 'Idempotency-Key': randomUUID() }).expect(201)).body);
      const askAs = async (message: string) => assistantReplySchema.parse((await s.as('post', '/assistant/messages', { message }).expect(200)).body);
      return { ...s, order, askAs };
    };

    it("a logged-in shopper's own order: where it is, in words, with a link to it", async () => {
      const riya = await withOrder('Riya');
      const reply = await riya.askAs(`where is my order ${riya.order.number}?`);
      expect(reply.text).toMatch(new RegExp(`^Order ${riya.order.number}, placed \\d+ \\w+, ₹2,647: Throw Blanket × 2\\. It's confirmed \\(cash on delivery\\) and will ship soon\\.$`));
      expect(reply.link).toEqual({ label: 'Open the order', href: `/account/orders/${riya.order.number}` });

      const list = await riya.askAs('my orders');
      expect(list.text).toMatch(new RegExp(`^Your latest orders:\\n${riya.order.number} \\(\\d+ \\w+\\): confirmed, pay on delivery, ₹2,647, Throw Blanket, 2 items$`));
      expect(list.quickReplies).toEqual([`Order ${riya.order.number}`]);
    });

    it("someone else's order is just not found; a guest is asked to log in", async () => {
      const riya = await withOrder('Asha');
      const other = await signUp(app, 'Kabir');
      const res = await other.as('post', '/assistant/messages', { message: `status of ${riya.order.number}` }).expect(200);
      expect(assistantReplySchema.parse(res.body).text).toBe(`I couldn't find order ${riya.order.number} in your account. The number is in your order confirmation email.`);

      const guest = await ask(`track ${riya.order.number}`);
      expect(guest.text).toBe('Log in and I can tell you where your orders are.');
      expect(guest.link).toEqual({ label: 'Log in', href: `/login?next=${encodeURIComponent(`/account/orders/${riya.order.number}`)}` });
    });

    it('an expired login is refused (so the web app refreshes it), not taken for a guest', async () => {
      await request(app.getHttpServer()).post('/api/assistant/messages').set('Authorization', 'Bearer not-a-real-token').send({ message: 'my orders' }).expect(401);
    });

    it('delivery, returns and paying: answers from the same numbers checkout uses', async () => {
      const cod = await ask('is cash on delivery available?');
      expect(cod.text).toBe('You can pay online (UPI, cards, net banking or wallets) or in cash on delivery. Cash on delivery is for orders up to ₹5,000, with a ₹49 fee, once your email address is confirmed. Store credit can be used only when paying online.');
      expect(cod.quickReplies).toEqual(['Returns and exchanges', 'Delivery charges', 'Track my order']);
      expect((await ask('return policy')).text).toMatch(/^You can return or exchange items within 7 days of delivery/);
      expect((await ask('delivery charges')).text).toMatch(/^Delivery is free on orders of ₹999 or more/);
    });
  });

  describe("what it didn't understand, for the admin", () => {
    const misses = assistantMissListSchema;

    it('counted as words only, most often first; the admin can dismiss one', async () => {
      const admin = await signUp(app, 'Meera');
      await prisma.user.update({ where: { id: admin.user.id }, data: { role: 'ADMIN' } });

      for (let i = 0; i < 3; i++) await ask('zither');
      await ask('kurta for diwali');
      const unclear = await ask('please show me some');
      expect(unclear.text).toMatch(/^Sorry, I didn't understand that\. I can find products/);
      // An email address, a phone number and a PIN code: none of it is kept
      await ask('sitar for riya.s@example.com call 9876543210 pin 411001');

      const all = misses.parse((await admin.as('get', '/admin/assistant/misses').expect(200)).body).data;
      const mine = all.filter((m) => ['zither', 'kurta diwali', 'please show me some', 'sitar call pin'].includes(m.phrase));
      expect(mine.map(({ kind, phrase, count }) => ({ kind, phrase, count }))).toEqual([
        { kind: 'NO_MATCH', phrase: 'zither', count: 3 },
        // then the same count: most recent first, then A to Z
        { kind: 'PARTIAL', phrase: 'kurta diwali', count: 1 },
        { kind: 'UNCLEAR', phrase: 'please show me some', count: 1 },
        { kind: 'NO_MATCH', phrase: 'sitar call pin', count: 1 },
      ]);
      expect(all.map((m) => m.phrase).filter((p) => /\d|@|example/.test(p))).toEqual([]);
      expect(mine[0]!.firstSeenOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      const partial = misses.parse((await admin.as('get', '/admin/assistant/misses?kind=PARTIAL').expect(200)).body).data;
      expect(partial.every((m) => m.kind === 'PARTIAL')).toBe(true);

      await admin.as('delete', `/admin/assistant/misses/${mine[0]!.id}`).expect(204);
      await admin.as('delete', `/admin/assistant/misses/${mine[0]!.id}`).expect(404);
      const after = misses.parse((await admin.as('get', '/admin/assistant/misses').expect(200)).body).data;
      expect(after.some((m) => m.phrase === 'zither')).toBe(false);
    });

    it('only for admins', async () => {
      await request(app.getHttpServer()).get('/api/admin/assistant/misses').expect(401);
      const shopper = await signUp(app, 'Dev');
      await shopper.as('get', '/admin/assistant/misses').expect(403);
    });
  });

  it('refuses an empty or very long message', async () => {
    for (const message of ['   ', 'x'.repeat(301)]) {
      const res = await request(app.getHttpServer()).post('/api/assistant/messages').send({ message }).expect(422);
      expect(problemSchema.parse(res.body).errors?.[0]?.path).toBe('message');
    }
  });
});
