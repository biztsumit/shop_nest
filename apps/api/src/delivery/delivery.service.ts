import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { deliveryWindow, type DeliveryEstimate } from '@shop/shared';
import type { Env } from '../config/env.js';
import { ShiprocketClient } from '../shipping/shiprocket.client.js';

type Courier = { courierName: string; days: number; cod: boolean };

// How long the couriers' answer for a PIN code is kept: it changes rarely, and the product page
// asks for it often. A failed check is kept briefly, so a Shiprocket outage isn't hammered.
const KEEP_MS = 6 * 60 * 60 * 1000;
const KEEP_FAILED_MS = 2 * 60 * 1000;
const MAX_PINCODES = 5_000;
// Estimates are for a typical parcel (clothes): 500 g
const WEIGHT_KG = 0.5;

// DELIVERY ESTIMATES (see delivery.ts in @shop/shared). Asks Shiprocket which couriers deliver
// from the pickup PIN code to the shopper's, and how long they take.
@Injectable()
export class DeliveryService {
  private readonly logger = new Logger(DeliveryService.name);
  // PIN code → the couriers (null = the check failed), and until when to trust it. The promise
  // itself is kept, so requests arriving together for the same PIN share one call.
  private readonly cache = new Map<string, { until: number; couriers: Promise<Courier[] | null> }>();

  constructor(
    private readonly shiprocket: ShiprocketClient,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private get pickupPincode(): string | undefined {
    return this.shiprocket.enabled ? this.config.get('SHIPROCKET_PICKUP_PINCODE', { infer: true }) : undefined;
  }

  async estimate(pincode: string, now = new Date()): Promise<DeliveryEstimate> {
    const unknown: DeliveryEstimate = { pincode, serviceable: null, cod: null, earliest: null, latest: null };
    const from = this.pickupPincode;
    if (!from) return unknown;
    const couriers = await this.couriers(from, pincode);
    if (couriers === null) return unknown;
    if (couriers.length === 0) return { pincode, serviceable: false, cod: false, earliest: null, latest: null };

    // From the fastest courier to a typical one (the middle of the list): Shiprocket picks the
    // courier by the account's rules when the parcel is booked, not always the fastest
    const days = couriers.map((c) => c.days).sort((a, b) => a - b);
    const window = deliveryWindow(now, this.config.get('DISPATCH_DAYS', { infer: true }), days[0]!, days[Math.floor((days.length - 1) / 2)]!);
    return { pincode, serviceable: true, cod: couriers.some((c) => c.cod), ...window };
  }

  private couriers(from: string, to: string): Promise<Courier[] | null> {
    const cached = this.cache.get(to);
    if (cached && cached.until > Date.now()) return cached.couriers;

    const entry = { until: Date.now() + KEEP_MS, couriers: Promise.resolve<Courier[] | null>(null) };
    entry.couriers = this.shiprocket.serviceability(from, to, WEIGHT_KG).catch((err: unknown) => {
      this.logger.warn({ err, pincode: to }, 'Delivery check failed');
      entry.until = Date.now() + KEEP_FAILED_MS;
      return null;
    });
    this.cache.delete(to);   // re-inserted at the end: the Map's order is oldest first
    this.cache.set(to, entry);
    if (this.cache.size > MAX_PINCODES) this.cache.delete(this.cache.keys().next().value!);
    return entry.couriers;
  }
}
