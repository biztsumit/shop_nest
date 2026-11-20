import { describe, expect, it } from "vitest";
import { deliveryWindow, deliveryWindowText, formatDeliveryDate } from "./delivery.js";

describe("delivery estimates", () => {
  it("counts from today in India, packing days first", () => {
    // 20 Nov, 22:00 in India is still 20 Nov there (16:30 UTC)
    expect(deliveryWindow(new Date("2026-11-20T16:30:00Z"), 1, 2, 4)).toEqual({ earliest: "2026-11-23", latest: "2026-11-25" });
    // 21 Nov, 00:30 in India (19:00 UTC on the 20th): already the next day there
    expect(deliveryWindow(new Date("2026-11-20T19:00:00Z"), 1, 2, 2)).toEqual({ earliest: "2026-11-24", latest: "2026-11-24" });
  });

  it("reads like a person wrote it", () => {
    expect(formatDeliveryDate("2026-11-24")).toBe("Tue, 24 Nov");
    expect(deliveryWindowText({ earliest: "2026-11-24", latest: "2026-11-24" })).toBe("Delivery by Tue, 24 Nov");
    expect(deliveryWindowText({ earliest: "2026-11-23", latest: "2026-11-25" })).toBe("Delivery Mon, 23 Nov – Wed, 25 Nov");
    expect(deliveryWindowText({ earliest: null, latest: null })).toBeNull();
  });
});
