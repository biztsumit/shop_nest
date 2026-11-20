import { z } from "zod";
import { pincodeSchema } from "./address.js";

// DELIVERY ESTIMATES: "Delivery by Mon, 24 Nov" for a PIN code, and whether cash on delivery is
// possible there. The couriers' own answer (Shiprocket's serviceability check) says how many days
// the journey takes; the shop adds the days it takes to pack and hand over the parcel.

// GET /api/delivery-estimate?pincode=411001
export const deliveryEstimateQuerySchema = z.object({ pincode: pincodeSchema });

export const deliveryEstimateSchema = z.object({
  pincode: z.string(),
  // null = we can't tell right now (couriers not set up on this shop, or not answering): say
  // nothing rather than something wrong
  serviceable: z.boolean().nullable(),
  // Whether a courier can collect cash there (null: can't tell)
  cod: z.boolean().nullable(),
  // Dates in India, "2026-11-24" (null unless serviceable)
  earliest: z.string().nullable(),
  latest: z.string().nullable(),
});
export type DeliveryEstimate = z.infer<typeof deliveryEstimateSchema>;

const IST = 5.5 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

// Today's date in India + `days`, as "2026-11-24"
const indiaDatePlus = (now: Date, days: number): string => new Date(now.getTime() + IST + days * DAY).toISOString().slice(0, 10);

// The delivery window: the shop hands the parcel over within `dispatchDays`, then the couriers
// take between `fastest` and `typical` days
export const deliveryWindow = (now: Date, dispatchDays: number, fastest: number, typical: number): { earliest: string; latest: string } => ({
  earliest: indiaDatePlus(now, dispatchDays + fastest),
  latest: indiaDatePlus(now, dispatchDays + Math.max(fastest, typical)),
});

// "2026-11-24" → "Tue, 24 Nov"
export const formatDeliveryDate = (date: string): string =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

// "Delivery by Tue, 24 Nov", or a range when the couriers vary: "Delivery Mon, 23 Nov – Wed, 25 Nov"
export const deliveryWindowText = (estimate: Pick<DeliveryEstimate, "earliest" | "latest">): string | null => {
  if (!estimate.earliest || !estimate.latest) return null;
  return estimate.earliest === estimate.latest
    ? `Delivery by ${formatDeliveryDate(estimate.latest)}`
    : `Delivery ${formatDeliveryDate(estimate.earliest)} – ${formatDeliveryDate(estimate.latest)}`;
};
