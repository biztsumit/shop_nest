import { describe, expect, it } from "vitest";
import { createReturnSchema, returnableUntil, returnAmounts } from "./returns.js";

const tee = { id: "00000000-0000-7000-8000-000000000001", lineTotal: 99800, quantity: 2 };   // 2 × ₹499
const mug = { id: "00000000-0000-7000-8000-000000000002", lineTotal: 30000, quantity: 1 };   // 1 × ₹300

describe("return amounts", () => {
  it("what was paid for the items, without delivery", () => {
    expect(returnAmounts({ items: [tee, mug], discount: 0, earlier: [], requested: [{ orderItemId: tee.id, quantity: 1 }] }))
      .toEqual([{ orderItemId: tee.id, quantity: 1, amount: 49900 }]);
  });

  it("the coupon's share comes off, as on the invoice", () => {
    // ₹100 off ₹1,298: the tees carry ₹76.89, the mug ₹23.11
    const [mugBack] = returnAmounts({ items: [tee, mug], discount: 10000, earlier: [], requested: [{ orderItemId: mug.id, quantity: 1 }] });
    expect(mugBack!.amount).toBe(30000 - 2311);
  });

  it("returned one at a time, the last unit takes what's left: every paisa exactly once", () => {
    const odd = { id: tee.id, lineTotal: 10000, quantity: 3 };   // ₹100 for 3
    const first = returnAmounts({ items: [odd], discount: 0, earlier: [], requested: [{ orderItemId: odd.id, quantity: 1 }] });
    const second = returnAmounts({ items: [odd], discount: 0, earlier: first, requested: [{ orderItemId: odd.id, quantity: 2 }] });
    expect(first[0]!.amount + second[0]!.amount).toBe(10000);
    expect(() => returnAmounts({ items: [odd], discount: 0, earlier: [...first, ...second], requested: [{ orderItemId: odd.id, quantity: 1 }] }))
      .toThrow(/Only 0/);
  });
});

describe("return requests", () => {
  it("seven days from delivery", () => {
    expect(returnableUntil("2026-11-19T10:00:00.000Z")!.toISOString()).toBe("2026-11-26T10:00:00.000Z");
    expect(returnableUntil(null)).toBeNull();
  });

  it("needs an item, no item twice, and a note for 'something else'", () => {
    const item = { orderItemId: tee.id, quantity: 1 };
    expect(createReturnSchema.safeParse({ items: [item], reason: "WRONG_SIZE" }).success).toBe(true);
    expect(createReturnSchema.safeParse({ items: [], reason: "WRONG_SIZE" }).success).toBe(false);
    expect(createReturnSchema.safeParse({ items: [item, item], reason: "WRONG_SIZE" }).success).toBe(false);
    expect(createReturnSchema.safeParse({ items: [item], reason: "OTHER" }).success).toBe(false);
    expect(createReturnSchema.safeParse({ items: [item], reason: "OTHER", note: "Smells odd" }).success).toBe(true);
  });
});
