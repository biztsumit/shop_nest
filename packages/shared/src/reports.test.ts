import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { daysInRange, reportQuerySchema, todayInIndia } from "./reports.js";

describe("report ranges", () => {
  // 2 Dec 2026, 1:00 am in India is still 1 Dec in UTC
  beforeEach(() => vi.useFakeTimers({ now: new Date("2026-12-01T19:30:00Z") }));
  afterEach(() => vi.useRealTimers());

  const errors = (query: object) => {
    const result = reportQuerySchema.safeParse(query);
    return result.success ? [] : result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  };

  it("knows today by India's calendar, and counts days with both ends included", () => {
    expect(todayInIndia()).toBe("2026-12-02");
    expect(daysInRange("2026-11-01", "2026-11-30")).toBe(30);
    expect(daysInRange("2026-12-02", "2026-12-02")).toBe(1);
    expect(daysInRange("2024-02-01", "2024-02-29")).toBe(29);
  });

  it("is the last 7, 30 or 90 days (30 if nothing is given)", () => {
    expect(reportQuerySchema.parse({})).toEqual({ days: 30 });
    expect(reportQuerySchema.parse({ days: "7" })).toEqual({ days: 7 });
    expect(errors({ days: "8" })).toEqual(["days: must be 7, 30 or 90"]);
  });

  it("or exact dates, today allowed", () => {
    expect(reportQuerySchema.parse({ from: "2026-11-01", to: "2026-11-30" })).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(reportQuerySchema.parse({ from: "2026-12-02", to: "2026-12-02" })).toEqual({ from: "2026-12-02", to: "2026-12-02" });
  });

  it("refuses ranges that make no sense, saying why", () => {
    expect(errors({ from: "2026-11-01" })).toEqual(["to: is required with from"]);
    expect(errors({ to: "2026-11-30" })).toEqual(["from: is required with to"]);
    expect(errors({ days: "7", from: "2026-11-01", to: "2026-11-30" })).toEqual(["days: give either days, or from and to, not both"]);
    expect(errors({ from: "2026-11-30", to: "2026-11-01" })).toEqual(["to: must be on or after from"]);
    expect(errors({ from: "2026-12-01", to: "2026-12-31" })).toEqual(["to: can't be after today (2026-12-02 in India)"]);
    expect(errors({ from: "2025-01-01", to: "2026-11-30" })).toEqual(["to: must be at most 366 days after from"]);
    expect(errors({ from: "2026-02-30", to: "2026-11-30" })).toEqual(["from: must be a date like 2026-11-01"]);
    expect(errors({ from: "1 Nov", to: "2026-11-30" })).toEqual(["from: must be a date like 2026-11-01"]);
  });
});
