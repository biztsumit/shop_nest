import { describe, expect, it } from "vitest";
import { describeAsk, missPhrase, productsPageHref, understand, variantFits, variantLabel, variantWords, type ShopWords } from "./assistant.js";
import { formatPrice } from "./money.js";

const shop: ShopWords = {
  colours: ["Black", "Navy", "Light Blue", "Blue", "White", "Maroon"],
  sizes: ["S", "M", "L", "XL", "XXL", "UK 8", "UK 10", "28", "Free Size"],
};
const read = (message: string) => understand(message, shop);

describe("understand: prices", () => {
  it.each([
    ["kurta under 2000", { maxPrice: 200_000 }],
    ["kurta below ₹1,500", { maxPrice: 150_000 }],
    ["kurta under rs. 999", { maxPrice: 99_900 }],
    ["kurta less than 2k", { maxPrice: 200_000 }],
    ["kurta upto 1500/-", { maxPrice: 150_000 }],
    ["kurta 1500 se kam", { maxPrice: 150_000 }],
    ["kurta above 3000", { minPrice: 300_000 }],
    ["kurta between 500 and 1000", { minPrice: 50_000, maxPrice: 100_000 }],
    ["kurta 1000-500", { minPrice: 50_000, maxPrice: 100_000 }],
    ["kurta around 1000", { minPrice: 80_000, maxPrice: 120_000 }],
  ])("%s", (message, price) => {
    expect(read(message)).toEqual({ kind: "products", search: "kurta", ...price });
  });
});

describe("understand: colour, size, sale, order", () => {
  it("a colour and a size the shop has, and the rest searched", () => {
    expect(read("I want a navy hoodie in size XL")).toEqual({ kind: "products", search: "hoodie", colour: "Navy", size: "XL" });
  });

  it("the longest name wins: light blue, not blue", () => {
    expect(read("light blue shirt")).toMatchObject({ colour: "Light Blue", search: "shirt" });
  });

  it("a one-letter size only after 'size', so ordinary words and prices aren't sizes", () => {
    expect(read("tee size m")).toEqual({ kind: "products", search: "tee", size: "M" });
    expect(read("shoes uk 8")).toEqual({ kind: "products", search: "shoes", size: "UK 8" });
    expect(read("jeans size 28 under 2000")).toEqual({ kind: "products", search: "jeans", size: "28", maxPrice: 200_000 });
    expect(read("m&s style tee")).toEqual({ kind: "products", search: "style tee" });
  });

  it("sale and sort words", () => {
    expect(read("cheapest sarees on sale")).toEqual({ kind: "products", search: "sarees", onSale: true, sort: "price_asc" });
    expect(read("best rated blankets")).toEqual({ kind: "products", search: "blankets", sort: "rating" });
  });

  it("just a filter is fine: everything on sale", () => {
    expect(read("show me what's on sale")).toEqual({ kind: "products", onSale: true });
  });

  it("adding to the cart: the same reading, marked as an add; a bag is still a product", () => {
    expect(read("add the maroon kurta size M to my cart")).toEqual({ kind: "add", search: "kurta", colour: "Maroon", size: "M" });
    expect(read("put cotton throw blanket in my bag")).toEqual({ kind: "add", search: "cotton throw blanket" });
    expect(read("please add to cart")).toEqual({ kind: "add" });
    expect(read("leather bag under 3000")).toEqual({ kind: "products", search: "leather bag", maxPrice: 300_000 });
    expect(read("padded jacket")).toEqual({ kind: "products", search: "padded jacket" });
  });

  it("questions about delivery, returns and paying", () => {
    expect(read("do you have cash on delivery?")).toEqual({ kind: "faq", topic: "payment" });
    expect(read("can I pay by UPI")).toEqual({ kind: "faq", topic: "payment" });
    expect(read("what is your return policy")).toEqual({ kind: "faq", topic: "returns" });
    expect(read("how do I exchange for another size")).toEqual({ kind: "faq", topic: "returns" });
    expect(read("delivery charges?")).toEqual({ kind: "faq", topic: "delivery" });
    expect(read("how long does shipping take")).toEqual({ kind: "faq", topic: "delivery" });
    // About an order, not the shop: the order wins
    expect(read("refund for SN000173")).toEqual({ kind: "order", number: "SN000173" });
    expect(read("when will my order arrive")).toEqual({ kind: "order", number: null });
  });

  it("orders, greetings, thanks and help", () => {
    expect(read("where is my order SN000173?")).toEqual({ kind: "order", number: "SN000173" });
    expect(read("track my order")).toEqual({ kind: "order", number: null });
    expect(read("Hello!")).toEqual({ kind: "greeting" });
    expect(read("ok thanks")).toEqual({ kind: "thanks" });
    expect(read("help")).toEqual({ kind: "help" });
    expect(read("please show me some")).toEqual({ kind: "unclear" });
  });
});

describe("describeAsk and productsPageHref", () => {
  const ask = { search: "kurta", colour: "Black", size: "L", maxPrice: 200_000, onSale: true, sort: "price_asc" as const };

  it("says back what was understood", () => {
    expect(describeAsk(ask, formatPrice)).toBe("black kurta in size L under ₹2,000, on sale, cheapest first");
    expect(describeAsk({ minPrice: 50_000, maxPrice: 100_000 }, formatPrice)).toBe("products between ₹500 and ₹1,000");
  });

  it("what it says back reads back the same (the chat's buttons send it as a message)", () => {
    for (const a of [ask, { search: "hoodie", colour: "Light Blue", sort: "rating" as const }, { search: "shoes", size: "UK 10", minPrice: 150_000 }, { onSale: true }]) {
      expect(read(describeAsk(a, formatPrice))).toEqual({ kind: "products", ...a });
    }
  });

  it("links to the same thing on the products page, prices in rupees", () => {
    expect(productsPageHref(ask)).toBe("/products?search=kurta&maxPrice=2000&colour=Black&size=L&onSale=true&sort=price_asc");
    expect(productsPageHref({})).toBe("/products");
  });
});

describe("picking a variant", () => {
  const maroonM = { size: "M", colour: "Maroon" };

  it("variantFits: what was asked, ignoring case; nothing asked fits anything", () => {
    expect(variantFits(maroonM, { colour: "maroon", size: "m" })).toBe(true);
    expect(variantFits(maroonM, { size: "L" })).toBe(false);
    expect(variantFits({}, { colour: null, size: null })).toBe(true);
  });

  it("variantLabel: colour, then size, then the rest", () => {
    expect(variantLabel(maroonM)).toBe("Maroon / M");
    expect(variantLabel({ material: "Silk", size: "L" })).toBe("L / Silk");
  });

  it("variantWords: words understand() reads back, or null for options a message can't pick", () => {
    expect(variantWords(maroonM)).toBe("maroon size M");
    expect(read(`add cotton kurta ${variantWords(maroonM)!}`)).toEqual({ kind: "add", search: "cotton kurta", colour: "Maroon", size: "M" });
    expect(variantWords({ material: "Silk" })).toBeNull();
  });
});

describe("what it didn't understand, kept without personal data", () => {
  it("email addresses and links are not read as search words", () => {
    expect(read("kurta riya.s@example.com")).toEqual({ kind: "products", search: "kurta" });
    expect(read("https://example.com/kurta-123")).toEqual({ kind: "help" });
  });

  it("missPhrase keeps only words: no numbers, emails or links, at most 6 words", () => {
    expect(missPhrase("Kurta for my Wedding!!")).toBe("kurta for my wedding");
    expect(missPhrase("call me on 98765 43210 or riya@example.com")).toBe("call me on or");
    expect(missPhrase("pin 411001 flat b2 www.example.com")).toBe("pin flat");
    expect(missPhrase("one two three four five six seven")).toBe("one two three four five six");
    expect(missPhrase("12 34 ?")).toBe("");
  });
});
