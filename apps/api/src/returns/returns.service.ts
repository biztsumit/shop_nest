import { ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  formatPrice,
  OPEN_RETURN_STATUSES,
  RETURN_REASONS,
  RETURN_WINDOW_DAYS,
  returnableUntil,
  returnAmounts,
  type AdminOrder,
  type AdminReturnListQuery,
  type AdminReturnSummary,
  type BookShipment,
  type CreateReturn,
  type Order,
  type OrderAddress,
  type RefundReturn,
  type ReturnStatus,
} from '@shop/shared';
import { AdminOrdersService } from '../admin/admin-orders.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ValidationFailedException } from '../common/validation.js';
import type { Env } from '../config/env.js';
import { EmailQueue } from '../email/email-queue.js';
import { returnApprovedMessage, returnPickupBookedMessage, returnRejectedMessage, returnRequestedMessage } from '../email/templates.js';
import { Prisma } from '../generated/prisma/client.js';
import { OrdersService } from '../orders/orders.service.js';
import { RefundsService } from '../payments/refunds.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ShiprocketClient, type ShiprocketReturnInput } from '../shipping/shiprocket.client.js';

// A return with what the emails and the courier need
const RETURN_DETAILS = {
  order: { select: { id: true, number: true, shippingAddress: true, user: { select: { email: true, name: true } } } },
  items: { include: { orderItem: { select: { productName: true, options: true, position: true, variantId: true, sku: true, productSlug: true, hsnCode: true } } } },
  shipments: { where: { cancelledAt: null } },
} satisfies Prisma.ReturnRequestInclude;
type ReturnDetails = Prisma.ReturnRequestGetPayload<{ include: typeof RETURN_DETAILS }>;

const IST = 5.5 * 60 * 60 * 1000;
const clip = (text: string, max: number): string => text.slice(0, max);
const statusWords = (status: ReturnStatus): string => status.toLowerCase();

// RETURNS (see returns.ts in @shop/shared for the steps). Every step is a CLAIM ("only if it's
// still X"), so two clicks or two admins can't approve, receive or refund a return twice, and
// the database allows one open return per order.
@Injectable()
export class ReturnsService {
  private readonly logger = new Logger(ReturnsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly orders: OrdersService,
    private readonly adminOrders: AdminOrdersService,
    private readonly refunds: RefundsService,
    private readonly shiprocket: ShiprocketClient,
    private readonly audit: AuditService,
    private readonly emails: EmailQueue,
  ) {}

  // ---------- The shopper ----------

  // Asks to send items back. Returns the order, with the new return on it.
  async request(userId: string, number: string, input: Required<CreateReturn>, now = new Date()): Promise<Order> {
    const order = await this.prisma.order.findFirst({
      where: { number, userId },
      include: {
        items: { orderBy: { position: 'asc' } },
        user: { select: { email: true, name: true } },
        returns: { where: { status: { notIn: ['REJECTED', 'CANCELLED'] } }, include: { items: true } },
      },
    });
    if (!order) throw new NotFoundException('No such order');
    if (order.status !== 'DELIVERED') throw new ConflictException('Only delivered orders can be returned.');
    const until = returnableUntil(order.deliveredAt);
    if (!until || now > until) throw new ConflictException(`Returns are accepted for ${RETURN_WINDOW_DAYS} days after delivery, and this order's time is up.`);
    if (order.returns.some((r) => (OPEN_RETURN_STATUSES as readonly string[]).includes(r.status))) {
      throw new ConflictException('This order already has a return in progress.');
    }

    // Each item must be from this order, and not already sent back
    const earlier = order.returns.flatMap((r) => r.items);
    const problems = input.items.flatMap((wanted, i) => {
      const item = order.items.find((it) => it.id === wanted.orderItemId);
      if (!item) return [{ path: `items.${i}.orderItemId`, message: 'is not an item of this order' }];
      const left = item.quantity - earlier.filter((e) => e.orderItemId === item.id).reduce((s, e) => s + e.quantity, 0);
      if (wanted.quantity > left) return [{ path: `items.${i}.quantity`, message: left === 0 ? 'was already returned' : `only ${left} can still be returned` }];
      return [];
    });
    if (problems.length > 0) throw new ValidationFailedException(problems);

    const amounts = returnAmounts({ items: order.items, discount: order.discount, earlier, requested: input.items });
    const refundAmount = amounts.reduce((s, a) => s + a.amount, 0);
    if (refundAmount === 0) throw new UnprocessableEntityException('These items were free with the coupon, so there is nothing to refund.');

    let created;
    try {
      created = await this.prisma.returnRequest.create({
        data: { orderId: order.id, reason: input.reason, note: input.note, refundAmount, refundTo: input.refundTo, items: { create: amounts } },
        include: RETURN_DETAILS,
      });
    } catch (err) {
      // The one-open-return-per-order index: a second tab or a second click got there first
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('This order already has a return in progress.');
      throw err;
    }
    this.logger.log({ number, returnNumber: created.number, refundAmount }, 'Return requested');
    await this.emails.enqueue(returnRequestedMessage(order.user.email, order.user.name, forEmail(created), this.link(`/account/orders/${number}`)));
    return this.orders.get(userId, number);
  }

  // The shopper changed their mind, before the shop approved it
  async cancel(userId: string, number: string, returnNumber: string): Promise<Order> {
    const cancelled = await this.prisma.returnRequest.updateMany({
      where: { number: returnNumber, status: 'REQUESTED', order: { number, userId } },
      data: { status: 'CANCELLED', closedAt: new Date() },
    });
    if (cancelled.count === 0) {
      const ret = await this.prisma.returnRequest.findFirst({ where: { number: returnNumber, order: { number, userId } }, select: { status: true } });
      if (!ret) throw new NotFoundException('No such return');
      throw new ConflictException(`This return is ${statusWords(ret.status)}, so it can't be cancelled any more.`);
    }
    return this.orders.get(userId, number);
  }

  // ---------- The shop ----------

  async list(query: AdminReturnListQuery): Promise<AdminReturnSummary[]> {
    const { status } = query;
    const open = status === 'open';
    const rows = await this.prisma.returnRequest.findMany({
      where: { status: status === 'open' ? { in: [...OPEN_RETURN_STATUSES] } : status },
      // Waiting longest first, when it's about what still needs doing
      orderBy: { createdAt: open ? 'asc' : 'desc' },
      take: 100,
      include: { order: { select: { number: true, user: { select: { name: true, email: true } } } }, items: { select: { quantity: true } } },
    });
    return rows.map((r) => ({
      number: r.number,
      status: r.status,
      orderNumber: r.order.number,
      customer: r.order.user,
      reason: r.reason,
      itemCount: r.items.reduce((s, i) => s + i.quantity, 0),
      refundAmount: r.refundAmount,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async approve(number: string, actorId: string): Promise<AdminOrder> {
    const ret = await this.prisma.$transaction(async (tx) => {
      const ret = await this.claim(tx, number, ['REQUESTED'], 'approved', { status: 'APPROVED', approvedAt: new Date() });
      await this.audit.record(tx, {
        actorId,
        action: 'return.approve',
        entityType: 'order',
        entityId: ret.order.number,
        summary: `${ret.order.number}: return ${ret.number} approved (${formatPrice(ret.refundAmount)} to refund once it's back)`,
        changes: { returnStatus: { from: 'REQUESTED', to: 'APPROVED' } },
      });
      return ret;
    });
    await this.emails.enqueue(returnApprovedMessage(ret.order.user.email, ret.order.user.name, forEmail(ret), this.link(`/account/orders/${ret.order.number}`)));
    return this.adminOrders.get(ret.order.number);
  }

  async reject(number: string, reason: string, actorId: string): Promise<AdminOrder> {
    const ret = await this.prisma.$transaction(async (tx) => {
      const ret = await this.claim(tx, number, ['REQUESTED'], 'rejected', { status: 'REJECTED', rejectionReason: reason, closedAt: new Date() });
      await this.audit.record(tx, {
        actorId,
        action: 'return.reject',
        entityType: 'order',
        entityId: ret.order.number,
        summary: `${ret.order.number}: return ${ret.number} rejected. Reason: ${reason}`,
        changes: { returnStatus: { from: 'REQUESTED', to: 'REJECTED' } },
      });
      return ret;
    });
    await this.emails.enqueue(returnRejectedMessage(ret.order.user.email, ret.order.user.name, forEmail(ret), reason, this.link(`/account/orders/${ret.order.number}`)));
    return this.adminOrders.get(ret.order.number);
  }

  // Books the courier to collect the parcel from the shopper. Like booking a parcel going out
  // (ShippingService.book), each step is saved as it succeeds, and calling this again continues
  // from where it stopped.
  async bookPickup(number: string, pkg: BookShipment, actorId: string): Promise<AdminOrder> {
    const returnTo = this.shiprocket.returnsEnabled ? this.shiprocket.returnAddress : null;
    if (!returnTo) throw new ServiceUnavailableException("Return pickups with Shiprocket aren't set up on this shop (its keys, and the RETURN_TO_* address).");
    const ret = await this.prisma.returnRequest.findUnique({ where: { number }, include: RETURN_DETAILS });
    if (!ret) throw new NotFoundException('No such return');
    if (ret.status !== 'APPROVED') throw new ConflictException(`Only approved returns get a pickup; this one is ${statusWords(ret.status)}.`);
    let shipment = ret.shipments[0];
    if (shipment?.awb) throw new ConflictException('The pickup for this return is already booked.');

    if (!shipment) {
      // THE CLAIM, as for parcels going out: one active pickup per return
      try {
        shipment = await this.prisma.shipment.create({ data: { orderId: ret.orderId, returnId: ret.id, provider: 'SHIPROCKET', status: 'BOOKING', statusAt: new Date() } });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('This pickup is being booked right now.');
        throw err;
      }
    }
    if (!shipment.providerShipmentId) {
      try {
        const created = await this.shiprocket.createReturnOrder(this.returnInput(ret, returnTo, pkg));
        shipment = await this.prisma.shipment.update({
          where: { id: shipment.id },
          data: { providerOrderId: created.orderId, providerShipmentId: created.shipmentId, status: 'RETURN PENDING', statusAt: new Date() },
        });
      } catch (err) {
        await this.prisma.shipment.delete({ where: { id: shipment.id } });
        throw err;
      }
    }

    // Asking for a courier for a return also schedules the pickup
    const { awb, courierName } = await this.shiprocket.assignAwb(shipment.providerShipmentId!, true);
    const trackingUrl = `https://shiprocket.co/tracking/${encodeURIComponent(awb)}`;
    await this.prisma.$transaction(async (tx) => {
      await tx.shipment.update({
        where: { id: shipment.id },
        data: { awb, courierName: clip(courierName, 100), trackingUrl, status: 'PICKUP SCHEDULED', statusAt: new Date(), pickupRequestedAt: new Date() },
      });
      await this.audit.record(tx, {
        actorId,
        action: 'return.pickup',
        entityType: 'order',
        entityId: ret.order.number,
        summary: `${ret.order.number}: pickup for return ${ret.number} booked with ${courierName} (Shiprocket), tracking number ${awb}`,
        changes: { returnAwb: { from: null, to: awb } },
      });
    });
    this.logger.log({ returnNumber: number, awb, courierName }, 'Return pickup booked');
    await this.emails.enqueue(returnPickupBookedMessage(ret.order.user.email, ret.order.user.name, forEmail(ret), { courierName, awb, trackingUrl }, this.link(`/account/orders/${ret.order.number}`)));
    return this.adminOrders.get(ret.order.number);
  }

  // The parcel is back at the shop: its items go back on sale. By an admin, or by the courier's
  // tracking (`actorId` null, `via` says how).
  async receive(number: string, actorId: string | null, via?: string): Promise<AdminOrder> {
    const ret = await this.prisma.$transaction(async (tx) => {
      const ret = await this.claim(tx, number, ['APPROVED'], 'received', { status: 'RECEIVED', receivedAt: new Date() });
      // In a fixed order (by variant), so two transactions restocking the same variants can't
      // wait on each other
      const items = ret.items.filter((i) => i.orderItem.variantId).sort((a, b) => a.orderItem.variantId!.localeCompare(b.orderItem.variantId!));
      for (const item of items) {
        await tx.productVariant.update({ where: { id: item.orderItem.variantId! }, data: { stock: { increment: item.quantity } } });
      }
      await this.audit.record(tx, {
        actorId,
        action: 'return.receive',
        entityType: 'order',
        entityId: ret.order.number,
        summary: `${ret.order.number}: return ${ret.number} received${via ? ` (${via})` : ''}, items back on sale`,
        changes: { returnStatus: { from: 'APPROVED', to: 'RECEIVED' } },
      });
      return ret;
    });
    this.logger.log({ returnNumber: number, via }, 'Return received');
    return this.adminOrders.get(ret.order.number);
  }

  // Refunds a received return: through Razorpay, or (cash on delivery) recorded with how the
  // shop paid it back. The refund comes with a credit note if the order was invoiced.
  async refund(number: string, input: RefundReturn, actorId: string): Promise<AdminOrder> {
    const ret = await this.prisma.returnRequest.findUnique({ where: { number }, include: RETURN_DETAILS });
    if (!ret) throw new NotFoundException('No such return');
    if (ret.status !== 'RECEIVED') {
      throw new ConflictException(ret.status === 'REFUNDED' ? 'This return has already been refunded.' : `Only received returns can be refunded; this one is ${statusWords(ret.status)}.`);
    }
    // THE CLAIM: the money goes out (Razorpay) outside any transaction, so mark the return as
    // being refunded first; a second click stops here
    const claimed = await this.prisma.returnRequest.updateMany({ where: { id: ret.id, status: 'RECEIVED', refundingAt: null }, data: { refundingAt: new Date() } });
    if (claimed.count === 0) throw new ConflictException('This return is being refunded right now.');

    let refund;
    try {
      refund = await this.refunds.refund(
        ret.order.number,
        // Where the shopper asked it to go (a cash-on-delivery order refunded to store credit needs no reference)
        { amount: ret.refundAmount, reason: `Return ${ret.number}: ${RETURN_REASONS[ret.reason]}`, restock: false, to: ret.refundTo, reference: ret.refundTo === 'STORE_CREDIT' ? undefined : input.reference },
        actorId,
      );
    } catch (err) {
      // Nothing went out: free the return to be refunded again
      await this.prisma.returnRequest.update({ where: { id: ret.id }, data: { refundingAt: null } });
      throw err;
    }
    await this.prisma.returnRequest.update({ where: { id: ret.id }, data: { status: 'REFUNDED', refundId: refund.id, refundedAt: new Date() } });
    this.logger.log({ returnNumber: number, refundId: refund.id, amount: refund.amount }, 'Return refunded');
    return this.adminOrders.get(ret.order.number);
  }

  // The return pickup's courier says the parcel reached the shop (from ShippingService)
  async receivedByCourier(returnId: string, via: string): Promise<void> {
    const ret = await this.prisma.returnRequest.findUnique({ where: { id: returnId }, select: { number: true, status: true } });
    if (ret?.status !== 'APPROVED') return;   // already marked by an admin, or not ours to move
    try {
      await this.receive(ret.number, null, via);
    } catch (err) {
      if (!(err instanceof ConflictException)) throw err;   // an admin got there first: fine
    }
  }

  // ---------- Helpers ----------

  // Moves return `number` on, only if it's still in one of `from`; otherwise says why not
  private async claim(tx: Prisma.TransactionClient, number: string, from: ReturnStatus[], to: string, data: Prisma.ReturnRequestUpdateManyMutationInput): Promise<ReturnDetails> {
    const moved = await tx.returnRequest.updateMany({ where: { number, status: { in: from } }, data });
    if (moved.count === 0) {
      const ret = await tx.returnRequest.findUnique({ where: { number }, select: { status: true } });
      if (!ret) throw new NotFoundException('No such return');
      throw new ConflictException(`This return is ${statusWords(ret.status)}, so it can't be ${to}.`);
    }
    return tx.returnRequest.findUniqueOrThrow({ where: { number }, include: RETURN_DETAILS });
  }

  // The return as Shiprocket wants it: collect from the delivery address, bring to the shop
  private returnInput(ret: ReturnDetails, to: NonNullable<ShiprocketClient['returnAddress']>, pkg: BookShipment): ShiprocketReturnInput {
    const from = ret.order.shippingAddress as OrderAddress;
    return {
      order_id: ret.number,
      order_date: new Date(Date.now() + IST).toISOString().slice(0, 16).replace('T', ' '),
      pickup_customer_name: from.fullName,
      pickup_address: from.line1,
      pickup_address_2: from.line2,
      pickup_city: from.city,
      pickup_state: from.state,
      pickup_country: 'India',
      pickup_pincode: from.pincode,
      pickup_email: ret.order.user.email,
      pickup_phone: from.phone,
      shipping_customer_name: to.name,
      shipping_address: to.address,
      shipping_city: to.city,
      shipping_state: to.state,
      shipping_country: 'India',
      shipping_pincode: to.pincode,
      shipping_phone: to.phone,
      order_items: ret.items.map((i) => {
        const options = Object.values(i.orderItem.options as Record<string, string>);
        return {
          name: options.length ? `${i.orderItem.productName} (${options.join(', ')})` : i.orderItem.productName,
          sku: i.orderItem.sku ?? i.orderItem.variantId ?? i.orderItem.productSlug,
          units: i.quantity,
          selling_price: Math.round(i.amount / i.quantity) / 100,
          hsn: i.orderItem.hsnCode,
        };
      }),
      payment_method: 'Prepaid',
      sub_total: ret.refundAmount / 100,
      length: pkg.lengthCm,
      breadth: pkg.breadthCm,
      height: pkg.heightCm,
      weight: pkg.weightGrams / 1000,
    };
  }

  private link(path: string): string {
    return `${this.config.get('WEB_ORIGIN', { infer: true })}${path}`;
  }
}

const forEmail = (r: ReturnDetails) => ({
  number: r.number,
  orderNumber: r.order.number,
  refundAmount: r.refundAmount,
  items: [...r.items]
    .sort((a, b) => a.orderItem.position - b.orderItem.position)
    .map((i) => ({ productName: i.orderItem.productName, options: i.orderItem.options as Record<string, string>, quantity: i.quantity })),
});
