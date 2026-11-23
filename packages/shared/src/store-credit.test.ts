import { describe, expect, it } from "vitest";
import { splitRefund } from "./store-credit.js";

describe("splitting a refund", () => {
  it("sends it all back the way it was paid when it can", () => {
    expect(splitRefund(50_000, "ORIGINAL", 80_000)).toEqual({ original: 50_000, storeCredit: 0 });
  });

  it("sends it all to store credit when asked", () => {
    expect(splitRefund(50_000, "STORE_CREDIT", 80_000)).toEqual({ original: 0, storeCredit: 50_000 });
  });

  it("gives back to store credit what was paid with store credit", () => {
    // ₹800 paid online, ₹300 with store credit; ₹600 already went back to the card
    expect(splitRefund(50_000, "ORIGINAL", 20_000)).toEqual({ original: 20_000, storeCredit: 30_000 });
    // Paid entirely with store credit
    expect(splitRefund(50_000, "ORIGINAL", 0)).toEqual({ original: 0, storeCredit: 50_000 });
  });
});
