import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  describeAsk,
  formatPrice,
  missPhrase,
  productsPageHref,
  understand,
  variantFits,
  variantLabel,
  variantWords,
  type AssistantMissKind,
  type AssistantReply,
  type ProductAsk,
  type ProductPage,
  type ShopWords,
} from '@shop/shared';
import type { AuthUser } from '../auth/auth-user.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { FAQ_ANSWERS, orderLine, orderStory } from './shop-answers.js';

// The shop assistant: the chat on the storefront. No AI model and no paid service: the message
// is read with plain rules (understand(), in @shop/shared) and answered from the public catalog,
// through CatalogService, so it shows exactly what the products page would (ACTIVE products,
// the same typo-tolerant search). It keeps no conversation: every message stands alone, and the
// buttons it offers are whole messages ("cheapest kurta under ₹2,000").

const SHOWN = 6;
const WORDS_FOR = 5 * 60_000;   // the shop's colour and size names, kept 5 minutes

const say = (ask: ProductAsk): string => describeAsk(ask, formatPrice);

// Buttons for the shop's questions, each read back as that question
const FAQ_BUTTONS = [
  { topic: 'payment', text: 'Cash on delivery?' },
  { topic: 'returns', text: 'Returns and exchanges' },
  { topic: 'delivery', text: 'Delivery charges' },
  { topic: null, text: 'Track my order' },
] as const;

const HELP = 'I can find products for you: say what it is, and if you like a colour, a size or a price ("under ₹1500", "between 500 and 1000"), "on sale" or "cheapest". I can also add things to your cart ("add the blanket to my cart"), tell you where your order is, and answer about delivery, returns and cash on delivery. Or pick one:';

// A reply's parts, empty: each reply fills in what it has
const NOTHING: AssistantReply = { text: '', products: [], link: null, quickReplies: [], pick: { colour: null, size: null }, addToCart: null };

@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);
  private words: { until: number; value: ShopWords } | null = null;

  constructor(
    private readonly catalog: CatalogService,
    private readonly orders: OrdersService,
    private readonly prisma: PrismaService,
  ) {}

  // user: the logged-in shopper, if any (orders are only ever theirs)
  async reply(message: string, user?: AuthUser, now = Date.now()): Promise<AssistantReply> {
    const ask = understand(message, await this.shopWords(now));
    switch (ask.kind) {
      case 'greeting':
        return this.menu("Hi! I can help you find something. Tell me what you're looking for, like \"cotton kurta under ₹2000\" or \"black hoodie size L\".");
      case 'help':
        return this.menu(HELP);
      case 'unclear':
        await this.noteMiss('UNCLEAR', message, now);
        return this.menu(`Sorry, I didn't understand that. ${HELP}`);
      case 'thanks':
        return this.menu("You're welcome! Anything else?");
      case 'order':
        return this.order(ask.number, user);
      case 'faq':
        return { ...NOTHING, text: FAQ_ANSWERS[ask.topic], quickReplies: FAQ_BUTTONS.filter((b) => b.topic !== ask.topic).map((b) => b.text) };
      case 'products': {
        const { kind: _, ...wanted } = ask;
        return this.products(wanted, now);
      }
      case 'add': {
        const { kind: _, ...wanted } = ask;
        return this.add(wanted, now);
      }
    }
  }

  // "where is my order", "SN000173": the shopper's own orders only, through the same
  // OrdersService the My orders page uses (someone else's number is simply "not found")
  private async order(number: string | null, user?: AuthUser): Promise<AssistantReply> {
    const page = number ? `/account/orders/${number}` : '/account/orders';
    if (!user) {
      return { ...NOTHING, text: 'Log in and I can tell you where your orders are.', link: { label: 'Log in', href: `/login?next=${encodeURIComponent(page)}` } };
    }
    if (number) {
      try {
        const order = await this.orders.get(user.id, number);
        const returnable = order.status === 'DELIVERED' && order.returns.length === 0;
        return {
          ...NOTHING,
          text: orderStory(order),
          link: { label: 'Open the order', href: page },
          quickReplies: ['My orders', ...(returnable ? ['Returns and exchanges'] : [])],
        };
      } catch (err) {
        if (!(err instanceof NotFoundException)) throw err;
        return {
          ...NOTHING,
          text: `I couldn't find order ${number} in your account. The number is in your order confirmation email.`,
          link: { label: 'My orders', href: '/account/orders' },
        };
      }
    }
    const latest = await this.orders.list(user.id, 3);
    if (!latest.data.length) return this.menu("You haven't placed any orders yet. Can I help you find something?");
    return {
      ...NOTHING,
      text: ['Your latest orders:', ...latest.data.map(orderLine)].join('\n'),
      link: { label: 'All my orders', href: '/account/orders' },
      quickReplies: latest.data.map((o) => `Order ${o.number}`),
    };
  }

  // "add the maroon kurta size M to my cart". Finds it as a search would; when it comes down to
  // one product and one variant in stock, the reply says to add it (the browser does the adding:
  // a guest's cart lives there). Otherwise it asks which, with buttons that say so in full.
  private async add(ask: ProductAsk, now: number): Promise<AssistantReply> {
    if (!ask.search && !ask.colour && !ask.size) {
      return { ...NOTHING, text: 'Which product? Say its name, like "add cotton kurta size M", or tap Add under one I found.' };
    }
    const found = await this.products(ask, now);
    // The product named in full ("add cotton throw blanket") wins over others with those words
    const named = found.products.filter((p) => p.name.toLowerCase() === ask.search);
    const candidates = named.length === 1 ? named : found.products;
    if (candidates.length !== 1) {
      return found.products.length ? { ...found, text: found.text.replace(/:$/, '. Tap Add on the one you want:') } : found;
    }

    const product = candidates[0]!;
    const detail = await this.catalog.getProduct(product.slug);
    const inStock = detail.variants.filter((v) => v.stock > 0);
    const fits = inStock.filter((v) => variantFits(v.options, ask));
    const which = (options: Record<string, string>) => (Object.keys(options).length ? ` (${variantLabel(options)})` : '');
    const reply = { ...NOTHING, products: [product], pick: found.pick };

    if (fits.length === 1) {
      const variant = fits[0]!;
      return { ...reply, text: `Adding ${product.name}${which(variant.options)} to your cart…`, addToCart: { slug: product.slug, variantId: variant.id } };
    }
    if (inStock.length === 0) return { ...reply, text: `Sorry, ${product.name} is sold out right now.` };

    // Several fit (no size said), or none do (that size is sold out): the ones in stock, as buttons
    const choices = (fits.length ? fits : inStock).slice(0, 8);
    const buttons = choices.map((v) => variantWords(v.options)).filter((w): w is string => w !== null).map((w) => `add ${product.name.toLowerCase()} ${w}`);
    const listed = choices.map((v) => variantLabel(v.options)).join(', ');
    const asked = [ask.colour, ask.size && `size ${ask.size}`].filter(Boolean).join(' ');
    const text = fits.length
      ? `${product.name} is in stock in ${listed}. Which one?`
      : `${product.name} isn't in stock in ${asked}. It is in ${listed}:`;
    return { ...reply, text: buttons.length === choices.length ? text : `${text} Tap Add to pick.`, quickReplies: buttons };
  }

  // Tries what was asked; when nothing matches, loosens it a step at a time and says how
  private async products(ask: ProductAsk, now: number): Promise<AssistantReply> {
    let found = await this.find(ask, true);
    let used = ask;
    let note: string | null = null;

    if (!found.data.length) {
      found = await this.find(ask, false);
      if (found.data.length) note = `Everything I found for ${say(ask)} is out of stock right now:`;
    }
    // "kurta wedding": no product has both words, but kurtas exist. Try each word alone, the
    // last first (usually the thing itself: "cotton kurta").
    const words = ask.search?.split(' ') ?? [];
    for (const word of words.length > 1 && !found.data.length ? words.toReversed() : []) {
      found = await this.find({ ...ask, search: word }, true);
      if (found.data.length) {
        used = { ...ask, search: word };
        note = `Nothing matched all of "${ask.search}", so here's what I found for ${say(used)}:`;
        await this.noteMiss('PARTIAL', ask.search!, now);
        break;
      }
    }
    // A price, colour, size or "on sale" nothing fits: the same search without them
    const filtered = ask.minPrice !== undefined || ask.maxPrice !== undefined || ask.colour || ask.size || ask.onSale;
    if (!found.data.length && filtered) {
      const loose: ProductAsk = { ...(ask.search && { search: ask.search }), ...(ask.sort && { sort: ask.sort }) };
      found = await this.find(loose, true);
      if (found.data.length) {
        used = loose;
        note = `I couldn't find anything for ${say(ask)}. Here's what I found for ${say(loose)} without those filters:`;
      }
    }
    if (!found.data.length) {
      if (ask.search) await this.noteMiss('NO_MATCH', ask.search, now);
      return this.menu(`Sorry, I couldn't find anything for ${say(ask)}. Try other words, or pick one:`);
    }

    const corrected = found.searchedFor ? ` (I searched for "${found.searchedFor}")` : '';
    const text = note ?? `Here's what I found for ${say(used)}${corrected}:`;
    const shown: ProductAsk = found.searchedFor ? { ...used, search: found.searchedFor } : used;
    return {
      ...NOTHING,
      text,
      products: found.data,
      pick: { colour: shown.colour ?? null, size: shown.size ?? null },
      link: { label: found.nextCursor ? 'See them all on the products page' : 'Open on the products page', href: productsPageHref(shown) },
      quickReplies: this.narrower(shown),
    };
  }

  // Next steps as whole messages, written so understand() reads them back the same way
  private narrower(ask: ProductAsk): string[] {
    const next: ProductAsk[] = [];
    if (ask.sort !== 'price_asc') next.push({ ...ask, sort: 'price_asc' });
    if (!ask.onSale) next.push({ ...ask, onSale: true });
    if (ask.sort !== 'rating') next.push({ ...ask, sort: 'rating' });
    return next.map(say);
  }

  private find(ask: ProductAsk, inStock: boolean): Promise<ProductPage> {
    return this.catalog.listProducts({
      search: ask.search,
      minPrice: ask.minPrice,
      maxPrice: ask.maxPrice,
      colour: ask.colour ? [ask.colour] : undefined,
      size: ask.size ? [ask.size] : undefined,
      onSale: ask.onSale,
      inStock: inStock || undefined,
      sort: ask.sort ?? 'newest',
      limit: SHOWN,
    });
  }

  // A reply with no products, and the biggest categories (and sale) as buttons
  private async menu(text: string): Promise<AssistantReply> {
    const categories = (await this.catalog.listCategories())
      .filter((c) => c.parentId === null && c.productCount > 0)
      .sort((a, b) => b.productCount - a.productCount)
      .slice(0, 4)
      .map((c) => c.name);
    return { ...NOTHING, text, quickReplies: [...categories, "What's on sale?"] };
  }

  // Counts what it didn't understand, as words only (see missPhrase): one row per kind and
  // phrase, counted up in one statement so two shoppers at once can't both insert it. The day
  // is India time. A failure here must never cost the shopper their answer.
  private async noteMiss(kind: AssistantMissKind, text: string, now: number): Promise<void> {
    const phrase = missPhrase(text);
    if (!phrase) return;
    try {
      await this.prisma.$executeRaw`
        INSERT INTO assistant_misses (id, kind, phrase, first_seen_on, last_seen_on)
        VALUES (gen_random_uuid(), ${kind}::assistant_miss_kind, ${phrase},
                (${new Date(now)}::timestamptz AT TIME ZONE 'Asia/Kolkata')::date,
                (${new Date(now)}::timestamptz AT TIME ZONE 'Asia/Kolkata')::date)
        ON CONFLICT (kind, phrase) DO UPDATE
        SET count = assistant_misses.count + 1,
            last_seen_on = GREATEST(assistant_misses.last_seen_on, EXCLUDED.last_seen_on)`;
    } catch (err) {
      this.logger.warn({ err }, 'Could not count a message the assistant did not understand');
    }
  }

  // The colours and sizes on sale now (the products page's filter choices)
  private async shopWords(now: number): Promise<ShopWords> {
    if (!this.words || this.words.until < now) {
      const { colours, sizes } = await this.catalog.facets({ search: undefined, colour: undefined, size: undefined });
      this.words = { until: now + WORDS_FOR, value: { colours: colours.map((c) => c.value), sizes: sizes.map((s) => s.value) } };
    }
    return this.words.value;
  }
}
