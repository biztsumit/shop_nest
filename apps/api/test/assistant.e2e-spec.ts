import type { NestExpressApplication } from '@nestjs/platform-express';
import { assistantReplySchema, problemSchema, type AssistantReply } from '@shop/shared';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { catalogFixtures } from './support/catalog-fixtures.js';
import { createTestApp } from './support/create-app.js';
import { createTestPrisma, resetDatabase } from './support/database.js';

// The storefront's chat: plain rules over the real catalog. One shop for all the tests (the
// assistant keeps the shop's colour and size names for a few minutes).
describe('Shop assistant (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;

  const ask = async (message: string): Promise<AssistantReply> => {
    const res = await request(app.getHttpServer()).post('/api/assistant/messages').send({ message }).expect(200);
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
    expect((await ask('where is my order SN000173')).link).toEqual({ label: 'My orders', href: '/account/orders' });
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

  it('refuses an empty or very long message', async () => {
    for (const message of ['   ', 'x'.repeat(301)]) {
      const res = await request(app.getHttpServer()).post('/api/assistant/messages').send({ message }).expect(422);
      expect(problemSchema.parse(res.body).errors?.[0]?.path).toBe('message');
    }
  });
});
