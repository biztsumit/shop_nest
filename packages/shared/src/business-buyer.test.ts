import { describe, expect, it } from "vitest";
import { businessBuyerSchema, gstinSchema, gstinStateProblem } from "./invoices.js";

describe("business buyers", () => {
  it("takes a GSTIN typed in any case, with spaces, and keeps it in capitals", () => {
    expect(gstinSchema.parse("27aapfu 0939f1zv")).toBe("27AAPFU0939F1ZV");
    expect(businessBuyerSchema.parse({ gstin: "27AAPFU0939F1ZV", name: "  Acme Traders  " })).toEqual({ gstin: "27AAPFU0939F1ZV", name: "Acme Traders" });
  });

  it("refuses a typo, and a business without a name", () => {
    const typo = gstinSchema.safeParse("27AAPFU0939F1ZW");
    expect(typo.success).toBe(false);
    expect(typo.error?.issues[0]?.message).toMatch(/isn't a valid GSTIN/);
    expect(businessBuyerSchema.safeParse({ gstin: "27AAPFU0939F1ZV", name: " " }).success).toBe(false);
  });

  it("needs a delivery address in the GSTIN's state", () => {
    expect(gstinStateProblem("27AAPFU0939F1ZV", "Maharashtra")).toBeNull();
    expect(gstinStateProblem("27AAPFU0939F1ZV", "Karnataka")).toBe(
      "This GSTIN is registered in Maharashtra. Choose a delivery address in Maharashtra to claim the tax credit, or leave the GSTIN out.",
    );
  });
});
