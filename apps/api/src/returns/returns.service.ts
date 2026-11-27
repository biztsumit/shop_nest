import { ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  exchangeDifference,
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
import { exchangeSentMessage, orderRefundedMessage, returnApprovedMessage, returnPickupBookedMessage, returnRejectedMessage, returnRequestedMessage } from '../email/templates.js';
import { Prisma } from '../generated/prisma/client.js';
import { ORDER_INCLUDE, OrdersService, toOrder } from '../orders/orders.service.js';
import { RefundsService } from '../payments/refunds.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ShiprocketClient, type ShiprocketReturnInput } from '../shipping/shiprocket.client.js';

// A return with what the emails and the courier need
const RETURN_DETAILS = {
  order: { select: { id: true, number: true, userId: true, shippingAddress: true, buyerGstin: true, buyerBusinessName: true, user: { select: { email: true, name: true } } } },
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

    // An exchange: each replacement must be a size or colour of the same product, on sale, and
    // cost no more than what was paid for the item it replaces (there's no payment step)
    const exchange = input.resolution === 'EXCHANGE';
    const replacements = new Map<string, { variantId: string; unitPrice: number; options: Record<string, string> }>();
    if (exchange) {
      const variants = await this.prisma.productVariant.findMany({
        where: { id: { in: input.items.map((i) => i.replacementVariantId!) } },
        include: { product: { select: { slug: true, status: true } } },
      });
      const wrong = input.items.flatMap((wanted, i) => {
        const item = order.items.find((it) => it.id === wanted.orderItemId)!;
        const variant = variants.find((v) => v.id === wanted.replacementVariantId);
        const path = `items.${i}.replacementVariantId`;
        if (!variant || variant.product.slug !== item.productSlug || variant.product.status !== 'ACTIVE') {
          return [{ path, message: 'is not a size or colour of this product that is on sale' }];
        }
        const paid = amounts.find((a) => a.orderItemId === item.id)!.amount;
        if (variant.price * wanted.quantity > paid) {
          return [{ path, message: `costs more than you paid (${formatPrice(paid)}). Return it for store credit and order the other one instead.` }];
        }
        replacements.set(item.id, { variantId: variant.id, unitPrice: variant.price, options: variant.options as Record<string, string> });
        return [];
      });
      if (wrong.length > 0) throw new ValidationFailedException(wrong);
    }

    let created;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        // The replacements' stock is set aside now, so they're there when the parcel is back. In a
        // fixed order (by variant): two transactions can't wait on each other.
        const wanted = input.items.filter((i) => replacements.has(i.orderItemId)).sort((a, b) => replacements.get(a.orderItemId)!.variantId.localeCompare(replacements.get(b.orderItemId)!.variantId));
        for (const item of wanted) {
          const taken = await tx.productVariant.updateMany({ where: { id: replacements.get(item.orderItemId)!.variantId, stock: { gte: item.quantity } }, data: { stock: { decrement: item.quantity } } });
          if (taken.count === 0) {
            const name = order.items.find((it) => it.id === item.orderItemId)!.productName;
            throw new ConflictException(`${name} in the size or colour you chose has just sold out. Please choose another, or a refund.`);
          }
        }
        return tx.returnRequest.create({
          data: {
            orderId: order.id,
            reason: input.reason,
            note: input.note,
            refundAmount,
            // An exchange is refunded to store credit, which pays for the replacements
            refundTo: exchange ? 'STORE_CREDIT' : input.refundTo,
            resolution: input.resolution,
            items: {
              create: amounts.map((a) => {
                const r = replacements.get(a.orderItemId);
                return { ...a, ...(r && { replacementVariantId: r.variantId, replacementUnitPrice: r.unitPrice, replacementOptions: r.options }) };
              }),
            },
          },
          include: RETURN_DETAILS,
        });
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
    const cancelled = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.returnRequest.updateMany({
        where: { number: returnNumber, status: 'REQUESTED', order: { number, userId } },
        data: { status: 'CANCELLED', closedAt: new Date() },
      });
      if (moved.count === 1) await releaseReplacements(tx, returnNumber);
      return moved;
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
      resolution: r.resolution,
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
        summary: `${ret.order.number}: ${ret.resolution === 'EXCHANGE' ? 'exchange' : 'return'} ${ret.number} approved (${ret.resolution === 'EXCHANGE' ? 'replacement to send' : `${formatPrice(ret.refundAmount)} to refund`} once it's back)`,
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
      await releaseReplacements(tx, number);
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
      throw new ConflictException(
        ret.status === 'REFUNDED' ? 'This return has already been refunded.'
        : ret.status === 'EXCHANGED' ? 'The replacement for this exchange has already been sent.'
        : `Only received returns can be refunded; this one is ${statusWords(ret.status)}.`,
      );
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
        { amount: ret.refundAmount, reason: `${ret.resolution === 'EXCHANGE' ? 'Exchange' : 'Return'} ${ret.number}: ${RETURN_REASONS[ret.reason]}`, restock: false, to: ret.refundTo, reference: ret.refundTo === 'STORE_CREDIT' ? undefined : input.reference },
        actorId,
        undefined,
        // An exchange emails the shopper about the replacement instead
        ret.resolution === 'EXCHANGE',
      );
    } catch (err) {
      // Nothing went out: free the return to be refunded again
      await this.prisma.returnRequest.update({ where: { id: ret.id }, data: { refundingAt: null } });
      throw err;
    }
    if (ret.resolution === 'EXCHANGE') await this.sendReplacement(ret, refund.id, actorId);
    else await this.prisma.returnRequest.update({ where: { id: ret.id }, data: { status: 'REFUNDED', refundId: refund.id, refundedAt: new Date() } });
    this.logger.log({ returnNumber: number, refundId: refund.id, amount: refund.amount }, 'Return refunded');
    return this.adminOrders.get(ret.order.number);
  }

  // AN EXCHANGE, once its refund is in the shopper's store credit: the replacement order, paid
  // with it (see OrdersService.placeReplacement). If that can't be done (a replacement deleted
  // from the shop meanwhile, or the credit spent), the exchange ends as a refund to store credit
  // instead: the shopper loses nothing, and the stock set aside goes back on sale.
  private async sendReplacement(ret: ReturnDetails, refundId: string, actorId: string): Promise<void> {
    const lines = ret.items.map((i) => ({ variantId: i.replacementVariantId, quantity: i.quantity, unitPrice: i.replacementUnitPrice!, options: i.replacementOptions as Record<string, string> }));
    let placed;
    try {
      placed = await this.prisma.$transaction(async (tx) => {
        if (lines.some((l) => l.variantId === null)) throw new ConflictException('A replacement has been removed from the shop since the exchange was asked for.');
        const order = await this.orders.placeReplacement(tx, {
          userId: ret.order.userId,
          shippingAddress: ret.order.shippingAddress as OrderAddress,
          business: ret.order.buyerGstin ? { gstin: ret.order.buyerGstin, name: ret.order.buyerBusinessName! } : null,
          key: `exchange-${ret.number}`,
          lines: lines.map((l) => ({ ...l, variantId: l.variantId! })),
        });
        await tx.returnRequest.update({ where: { id: ret.id }, data: { status: 'EXCHANGED', refundId, refundedAt: new Date(), replacementOrderId: order.id } });
        await this.audit.record(tx, {
          actorId,
          action: 'return.exchange',
          entityType: 'order',
          entityId: ret.order.number,
          summary: `${ret.order.number}: exchange ${ret.number} done, replacement order ${order.number} placed (paid with the refund, in store credit)`,
          changes: { returnStatus: { from: 'RECEIVED', to: 'EXCHANGED' } },
        });
        return order;
      });
    } catch (err) {
      await this.prisma.$transaction(async (tx) => {
        await tx.returnRequest.update({ where: { id: ret.id }, data: { status: 'REFUNDED', refundId, refundedAt: new Date() } });
        await releaseReplacements(tx, ret.number);
      });
      this.logger.warn({ err, returnNumber: ret.number }, 'Exchange ended as a refund to store credit');
      const view = toOrder(await this.prisma.order.findUniqueOrThrow({ where: { id: ret.order.id }, include: ORDER_INCLUDE }));
      await this.emails.enqueue(orderRefundedMessage(ret.order.user.email, ret.order.user.name, view, ret.refundAmount, `Return ${ret.number}: we couldn't send the replacement, so we've refunded you instead.`, null, ret.refundAmount));
      const why = err instanceof ConflictException ? err.message : 'It could not be placed.';
      throw new ConflictException(`The replacement couldn't be sent: ${why} The return was refunded to the customer's store credit instead.`);
    }
    const difference = exchangeDifference(ret.refundAmount, lines);
    this.logger.log({ returnNumber: ret.number, replacementOrder: placed.number, difference }, 'Exchange replacement placed');
    await this.emails.enqueue(exchangeSentMessage(ret.order.user.email, ret.order.user.name, forEmail(ret), placed.number, difference, this.link(`/account/orders/${placed.number}`)));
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

// Puts the stock set aside for an exchange's replacements back on sale (it was cancelled,
// rejected, or ended as a refund)
async function releaseReplacements(tx: Prisma.TransactionClient, returnNumber: string): Promise<void> {
  const items = await tx.returnItem.findMany({
    where: { returnRequest: { number: returnNumber }, replacementVariantId: { not: null } },
    orderBy: { replacementVariantId: 'asc' },
  });
  for (const item of items) {
    await tx.productVariant.update({ where: { id: item.replacementVariantId! }, data: { stock: { increment: item.quantity } } });
  }
}

const forEmail = (r: ReturnDetails) => ({
  number: r.number,
  orderNumber: r.order.number,
  refundAmount: r.refundAmount,
  promise: r.resolution === 'EXCHANGE'
    ? 'send your replacement'
    : `refund ${formatPrice(r.refundAmount)}${r.refundTo === 'STORE_CREDIT' ? ' to your store credit' : ''}`,
  items: [...r.items]
    .sort((a, b) => a.orderItem.position - b.orderItem.position)
    .map((i) => ({ productName: i.orderItem.productName, options: i.orderItem.options as Record<string, string>, quantity: i.quantity })),
});
