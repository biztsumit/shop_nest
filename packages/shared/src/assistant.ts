import { z } from "zod";
import { productSummarySchema, type ProductSort } from "./catalog.js";

// ---------- The shop assistant (the chat on the storefront) ----------
//
// No AI model: the shopper's message is read with plain rules, here, and the API answers from
// the catalog. It understands what shoppers usually type when looking for something:
//   "cotton kurta under 2000", "black hoodie size L", "cheapest sandals", "sarees on sale",
//   "tees between 500 and 1000", "kurta 1500 se kam"
// and says what it understood, so a wrong guess is easy to spot. Anything else gets buttons.

export const assistantMessageSchema = z.object({
  message: z.string().trim().min(1, "is required").max(300, "must be at most 300 characters"),
});
export type AssistantMessage = z.infer<typeof assistantMessageSchema>;

export const assistantReplySchema = z.object({
  text: z.string(),
  products: z.array(productSummarySchema),
  // A link under the reply: "See all 14 on the products page"
  link: z.object({ label: z.string(), href: z.string() }).nullable(),
  // Buttons that send their text as the shopper's next message
  quickReplies: z.array(z.string()),
  // The colour and size asked for: a product's Add button picks the variant that has them
  pick: z.object({ colour: z.string().nullable(), size: z.string().nullable() }),
  // "add the blanket to my cart", and exactly one product and one in-stock variant fit: the
  // chat adds it (the cart is in the browser for guests, so the browser does the adding)
  addToCart: z.object({ slug: z.string(), variantId: z.uuid() }).nullable(),
});
export type AssistantReply = z.infer<typeof assistantReplySchema>;

// What a message asks for
export type ProductAsk = {
  search?: string;      // the words left after the price, colour, size and filler words
  minPrice?: number;    // paise
  maxPrice?: number;
  colour?: string;      // as the shop spells it ("Navy")
  size?: string;
  onSale?: boolean;
  sort?: ProductSort;
};
export type ShopperAsk =
  | { kind: "greeting" }
  | { kind: "thanks" }
  | { kind: "help" }
  // Nothing left once the filler words are gone ("can you show me something nice"): it gets the
  // help menu, and the words are counted for the admin (see missPhrase)
  | { kind: "unclear" }
  | { kind: "order"; number: string | null }
  | { kind: "faq"; topic: FaqTopic }
  | ({ kind: "products" | "add" } & ProductAsk);

// Questions about the shop rather than a product. Payment first: "cash on delivery" is about
// paying, not delivery.
export type FaqTopic = "payment" | "returns" | "delivery";
const FAQ: { topic: FaqTopic; pattern: RegExp }[] = [
  { topic: "payment", pattern: /\b(cod|cash on delivery|pay on delivery|payments?|pay|upi|cards?|net ?banking|emi|wallet)\b/ },
  { topic: "returns", pattern: /\b(returns?|returning|refunds?|exchanges?|replace(ment)?|send (it )?back|wapas)\b/ },
  { topic: "delivery", pattern: /\b(deliver(y|ies|ed)?|shipping|ship|courier|dispatch|how long|kitne din)\b/ },
];

// The shop's own colour and size names, so "navy" is known to be a colour and "xl" a size
export type ShopWords = { colours: string[]; sizes: string[] };

const GREETING = /^(hi+|hello+|hey+|hii+|namaste|namaskar|good (morning|afternoon|evening)|yo)\b[\s!.,]*(there)?[\s!.]*$/;
const THANKS = /^(ok(ay)?\s*)?(thanks?|thank you|thx|ty|dhanyavaad|dhanyavad|shukriya)\b/;
const HELP = /^(help|menu|start|what can you do|how does this work|\?+)[\s?!.]*$/;
const ORDER_NUMBER = /\bsn\s*-?\s*(\d{6})\b/;
// "add the kurta size m to my cart", "put it in my bag" (only "to/in my bag" is the cart: a
// bag can be a product)
const ADD = /^(?:please |pls |can you |kindly )?(?:add|put)\b|\b(?:to|in|into) (?:my |the )?(?:cart|bag|basket)\b/;
const ADD_WORDS = /\b(?:add|put)\b|\b(?:to|in|into) (?:my |the )?(?:cart|bag|basket)\b/g;
const ORDER_WORDS = /\b(my orders?|track(ing)?|where is my|order status|delivery status|when will (it|my order) (come|arrive)|kab aayega)\b/;

// Words that say nothing about the product ("show me some", "i am looking for a")
const FILLER = new Set([
  "i", "im", "am", "me", "my", "we", "you", "your", "it", "is", "are", "be", "do", "does", "can", "could", "would", "will",
  "want", "wanna", "need", "like", "looking", "look", "search", "searching", "find", "show", "see", "get", "buy", "give",
  "have", "has", "got", "any", "some", "something", "anything", "a", "an", "the", "for", "of", "with", "in", "on", "to",
  "and", "or", "please", "pls", "plz", "kindly", "hi", "hello", "hey", "there", "which", "what", "that", "this", "these",
  "those", "one", "ones", "item", "items", "product", "products", "thing", "things", "stuff", "available", "options",
  "price", "priced", "cost", "costs", "rs", "inr", "rupees", "rupee", "budget", "range", "size", "colour", "color",
  "first", "mujhe", "chahiye", "dikhao", "hai", "ka", "ki", "ke", "koi",
]);

// A number as typed: "2000", "2,000", "1.5k", "2k"
const NUMBER = String.raw`(\d{1,3}(?:,\d{2,3})+|\d+(?:\.\d+)?)(\s*k)?`;
const rupeesToPaise = (digits: string, k?: string): number => Math.round(Number(digits.replaceAll(",", "")) * (k ? 1000 : 1) * 100);

const PRICE_RULES: { pattern: RegExp; read: (m: RegExpMatchArray) => Pick<ProductAsk, "minPrice" | "maxPrice"> }[] = [
  // "between 500 and 1000", "from 500 to 1000", "500-1000", "500 to 1000"
  {
    pattern: new RegExp(String.raw`(?:between|from)?\s*${NUMBER}\s*(?:-|–|to|and)\s*${NUMBER}`),
    read: (m) => {
      const [a, b] = [rupeesToPaise(m[1]!, m[2]), rupeesToPaise(m[3]!, m[4])].sort((x, y) => x - y);
      return { minPrice: a, maxPrice: b };
    },
  },
  // "under 2000", "below 2k", "less than 1500", "upto 999", "within 3000", "max 500", "< 800"
  {
    pattern: new RegExp(String.raw`(?:under|below|less than|lower than|cheaper than|up\s*to|upto|within|max(?:imum)?|not more than|<=?)\s*${NUMBER}`),
    read: (m) => ({ maxPrice: rupeesToPaise(m[1]!, m[2]) }),
  },
  // "1500 se kam", "2000 ke andar", "2000 tak"
  { pattern: new RegExp(String.raw`${NUMBER}\s*(?:se kam|ke andar|tak)`), read: (m) => ({ maxPrice: rupeesToPaise(m[1]!, m[2]) }) },
  // "above 1000", "over 2k", "more than 500", "at least 800", "min 300", "> 500", "1000 se zyada"
  {
    pattern: new RegExp(String.raw`(?:above|over|more than|at least|atleast|min(?:imum)?|starting|>=?)\s*${NUMBER}`),
    read: (m) => ({ minPrice: rupeesToPaise(m[1]!, m[2]) }),
  },
  { pattern: new RegExp(String.raw`${NUMBER}\s*(?:se (?:zyada|jyada|upar))`), read: (m) => ({ minPrice: rupeesToPaise(m[1]!, m[2]) }) },
  // "around 1500", "about 2k": 20% either side
  {
    pattern: new RegExp(String.raw`(?:around|about|approx(?:imately)?|roughly|near)\s*${NUMBER}`),
    read: (m) => {
      const p = rupeesToPaise(m[1]!, m[2]);
      return { minPrice: Math.round(p * 0.8), maxPrice: Math.round(p * 1.2) };
    },
  },
];

const SORT_RULES: { pattern: RegExp; sort: ProductSort }[] = [
  { pattern: /\b(cheapest|lowest price|low to high|least expensive|sasta|saste|sasti)\b/, sort: "price_asc" },
  { pattern: /\b(most expensive|costliest|high to low|premium|priciest)\b/, sort: "price_desc" },
  { pattern: /\b(best rated|top rated|highest rated|best reviewed|most popular|popular|best)\b/, sort: "rating" },
  { pattern: /\b(newest|latest|new arrivals?|just in|new)\b/, sort: "newest" },
];
const SALE = /\b(on sale|sale|discount(ed|s)?|offers?|deals?)\b/;

// Lower case, accents and the rupee sign gone, "rs." and "₹" before a number dropped
const normalise = (text: string): string =>
  text.replace(EMAIL_OR_LINK, " ").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/₹|\brs\.?(?=\s*\d)|\binr(?=\s*\d)/g, " ")
    .replace(/(\d)\s*\/-/g, "$1")   // "2000/-"
    .replace(/\s+/g, " ").trim();

// An email address or a link says nothing about a product, and is never kept (see missPhrase)
const EMAIL_OR_LINK = /\S+@\S+|https?:\/\/\S+|www\.\S+/gi;

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Finds one of the shop's names as a whole word ("navy" in "navy hoodie", not in "navyblue")
const findName = (text: string, names: string[], { needsSizeWord = false } = {}): { name: string; at: RegExp } | null => {
  // Longest first: "light blue" before "blue", "UK 10" before "UK 1"
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    const plain = normalise(name);
    if (!plain) continue;
    const at = new RegExp(String.raw`(?<![\p{L}\p{N}])${needsSizeWord ? String.raw`(?:size|sz|in)\s+` : ""}${escape(plain)}(?![\p{L}\p{N}])`, "u");
    if (at.test(text)) return { name, at };
  }
  return null;
};

// A size is safe to spot on its own when it can't be an ordinary word or a price: "xl", "xxl",
// "uk 8", "free size". Short ones ("s", "m", "l") and plain numbers need "size" before them.
const standsAlone = (size: string): boolean => size.length >= 2 && !/^\d+$/.test(size) && !FILLER.has(normalise(size));

export const understand = (message: string, shop: ShopWords): ShopperAsk => {
  let text = normalise(message);
  if (!text || HELP.test(text)) return { kind: "help" };
  if (GREETING.test(text)) return { kind: "greeting" };
  if (THANKS.test(text)) return { kind: "thanks" };
  const order = text.match(ORDER_NUMBER);
  if (order || ORDER_WORDS.test(text)) return { kind: "order", number: order ? `SN${order[1]}` : null };
  const faq = FAQ.find((f) => f.pattern.test(text));
  if (faq) return { kind: "faq", topic: faq.topic };

  const adding = ADD.test(text);
  if (adding) text = text.replace(ADD_WORDS, " ");
  const ask: ProductAsk = {};
  for (const rule of PRICE_RULES) {
    const m = text.match(rule.pattern);
    if (!m) continue;
    Object.assign(ask, rule.read(m));
    text = text.replace(m[0], " ");
    break;
  }
  for (const rule of SORT_RULES) {
    const m = text.match(rule.pattern);
    if (!m) continue;
    ask.sort = rule.sort;
    text = text.replace(m[0], " ");
    break;
  }
  const sale = text.match(SALE);
  if (sale) {
    ask.onSale = true;
    text = text.replace(sale[0], " ");
  }
  // Sizes before colours: "size l" must not leave an "l"; a colour is never a size anyway
  const size = findName(text, shop.sizes, { needsSizeWord: true })
    ?? findName(text, shop.sizes.filter(standsAlone));
  if (size) {
    ask.size = size.name;
    text = text.replace(size.at, " ");
  }
  const colour = findName(text, shop.colours);
  if (colour) {
    ask.colour = colour.name;
    text = text.replace(colour.at, " ");
  }

  const words = (text.match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu) ?? []).filter((w) => w.length > 1 && !FILLER.has(w) && !/^\d+$/.test(w));
  if (words.length) ask.search = words.join(" ");
  if (adding) return { kind: "add", ...ask };
  if (Object.keys(ask).length === 0) return { kind: "unclear" };
  return { kind: "products", ...ask };
};

// "black kurtas in size L under ₹2,000, on sale": what was understood, said back
export const describeAsk = (ask: ProductAsk, formatPrice: (paise: number) => string): string => {
  const parts = [ask.colour?.toLowerCase(), ask.search ?? "products"].filter(Boolean).join(" ");
  const size = ask.size ? ` in size ${ask.size}` : "";
  const price = ask.minPrice !== undefined && ask.maxPrice !== undefined ? ` between ${formatPrice(ask.minPrice)} and ${formatPrice(ask.maxPrice)}`
    : ask.maxPrice !== undefined ? ` under ${formatPrice(ask.maxPrice)}`
    : ask.minPrice !== undefined ? ` over ${formatPrice(ask.minPrice)}` : "";
  const sale = ask.onSale ? ", on sale" : "";
  const sort = ask.sort === "price_asc" ? ", cheapest first" : ask.sort === "price_desc" ? ", most expensive first"
    : ask.sort === "rating" ? ", best rated first" : "";
  return `${parts}${size}${price}${sale}${sort}`;
};

// The products page showing the same thing (its prices are in rupees)
export const productsPageHref = (ask: ProductAsk): string => {
  const params = new URLSearchParams();
  if (ask.search) params.set("search", ask.search);
  if (ask.minPrice !== undefined) params.set("minPrice", String(Math.floor(ask.minPrice / 100)));
  if (ask.maxPrice !== undefined) params.set("maxPrice", String(Math.ceil(ask.maxPrice / 100)));
  if (ask.colour) params.set("colour", ask.colour);
  if (ask.size) params.set("size", ask.size);
  if (ask.onSale) params.set("onSale", "true");
  if (ask.sort) params.set("sort", ask.sort);
  const query = params.toString();
  return query ? `/products?${query}` : "/products";
};

// ---------- Picking a variant ----------

// Does a variant have the colour and size asked for? (Not asked = any.) Option names are lower
// case in the catalog ("colour", "size"); values are compared ignoring case.
export const variantFits = (options: Record<string, string>, pick: { colour?: string | null; size?: string | null }): boolean =>
  (!pick.colour || options.colour?.toLowerCase() === pick.colour.toLowerCase())
  && (!pick.size || options.size?.toLowerCase() === pick.size.toLowerCase());

// A variant as words understand() reads back: { colour: "Maroon", size: "M" } → "maroon size M".
// null when it has other options (a "material"), which a message can't pick.
export const variantWords = (options: Record<string, string>): string | null => {
  if (Object.keys(options).some((k) => k !== "colour" && k !== "size")) return null;
  return [options.colour?.toLowerCase(), options.size && `size ${options.size}`].filter(Boolean).join(" ");
};

// "Maroon / M": colour, then size, then anything else (the database keeps its own key order)
export const variantLabel = (options: Record<string, string>): string => {
  const rank = (k: string) => (k === "colour" ? 0 : k === "size" ? 1 : 2);
  return Object.entries(options).sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b)).map(([, v]) => v).join(" / ");
};

// ---------- What it didn't understand ----------
//
// Counted so the rules can grow ("wedding" should maybe be a filler word; nobody finds
// "sherwani" because the shop calls it "kurta set"). Without personal data: only words (no
// numbers, so no phone or PIN code; no email addresses or links), at most 6 of them, and no
// one's name, account, address or time: just how often and on which days.

export const assistantMissKindSchema = z.enum([
  "UNCLEAR",    // nothing it could read: it showed the help menu
  "NO_MATCH",   // read as a search, but nothing in the shop matched, even loosened
  "PARTIAL",    // nothing had all the words; it showed what one word found
]);
export type AssistantMissKind = z.infer<typeof assistantMissKindSchema>;

export const assistantMissSchema = z.object({
  id: z.uuid(),
  kind: assistantMissKindSchema,
  phrase: z.string(),
  count: z.number().int(),
  firstSeenOn: z.iso.date(),   // India-time days
  lastSeenOn: z.iso.date(),
});
export type AssistantMiss = z.infer<typeof assistantMissSchema>;
export const assistantMissListSchema = z.object({ data: z.array(assistantMissSchema) });
export type AssistantMissList = z.infer<typeof assistantMissListSchema>;

export const assistantMissQuerySchema = z.object({
  kind: assistantMissKindSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const MISS_WORDS = 6;

// A message (or the words it searched for) as it may be kept: lower-case words of letters only.
// "" when nothing is left.
export const missPhrase = (text: string): string =>
  (normalise(text).match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu) ?? [])
    .filter((w) => w.length > 1 && !/\p{N}/u.test(w))
    .slice(0, MISS_WORDS)
    .join(" ")
    .slice(0, 100);
