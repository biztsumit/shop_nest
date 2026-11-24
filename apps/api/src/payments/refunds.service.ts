import { BadGatewayException, ConflictException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { formatPrice, splitRefund, type CreateRefund, type Refund, type RefundTo } from '@shop/shared';
import { AuditService } from '../audit/audit.service.js';
import { ValidationFailedException } from '../common/validation.js';
import { EmailQueue } from '../email/email-queue.js';
import { orderRefundedMessage } from '../email/templates.js';
import { InvoicesService } from '../invoices/invoices.service.js';
import type { Order, Payment, Prisma, Refund as RefundRow } from '../generated/prisma/client.js';
import { ORDER_INCLUDE, OrdersService, toOrder } from '../orders/orders.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StoreCreditService } from '../store-credit/store-credit.service.js';
import { RazorpayClient } from './razorpay.client.js';

const REFUNDABLE_ORDER = ['PAID', 'SHIPPED', 'DELIVERED', 'EXPIRED', 'CANCELLED', 'REFUNDED'] as const;
const PAID_PAYMENT = ['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'];

// Giving money back. A refund goes back the way it was paid (`to: ORIGINAL`) or to the shopper's
// store credit (`to: STORE_CREDIT`, at once). Store credit spent on an order can only go back to
// store credit, so a refund of an order paid partly with it is split (see splitRefund).
//
// The tricky part: the database and Razorpay are two separate systems, and a refund must never
// happen twice (two clicks, two admins). So:
//   1. RESERVE the amount in our database first, inside a transaction that LOCKS the order row:
//      the refund is recorded (and the payment's "refunded so far" goes up), or the request is
//      refused if it would pass what was paid
//   2. THEN ask Razorpay to send the money (if any of it goes back online)
//   3. If Razorpay refuses or can't be reached, UNDO the reservation
// A second request arriving during step 2 already sees the reserved amount.
//
// Cash-on-delivery orders are different: there's no online payment to send money back to, so
// the shop pays the shopper back itself (UPI, bank transfer) and RECORDS it here, with a
// reference. See recordCashRefund.
//
// Store credit and the credit note are given once the money is on its way (PROCESSED): at once,
// or when Razorpay's webhook confirms a pending refund (see settle).
@Injectable()
export class RefundsService {
  private readonly logger = new Logger(RefundsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly razorpay: RazorpayClient,
    private readonly orders: OrdersService,
    private readonly emails: EmailQueue,
    private readonly audit: AuditService,
    private readonly invoices: InvoicesService,
    private readonly storeCredit: StoreCreditService,
  ) {}

  async list(number: string): Promise<Refund[]> {
    const order = await this.prisma.order.findUnique({ where: { number }, include: { refunds: { orderBy: { id: 'asc' } } } });
    if (!order) throw new NotFoundException('No such order');
    return order.refunds.map(toRefund);
  }

  // `actorId`: the admin, or null when the shop refunds by itself (a payment that came too late).
  // `silent`: no refund email (an exchange tells the shopper itself)
  async refund(number: string, input: CreateRefund, actorId: string | null, emailReason?: string, silent = false): Promise<Refund> {
    const order = await this.prisma.order.findUnique({ where: { number }, include: { payment: true, user: { select: { email: true, name: true } } } });
    if (!order) throw new NotFoundException('No such order');
    const to: RefundTo = input.to ?? 'ORIGINAL';
    if (input.reference && (order.paymentMethod !== 'COD' || to === 'STORE_CREDIT')) {
      throw new ValidationFailedException([{
        path: 'reference',
        message: order.paymentMethod === 'COD' ? "isn't needed for a refund to store credit" : 'is only for cash-on-delivery orders (this one is refunded through Razorpay)',
      }]);
    }
    if (order.paymentMethod === 'COD') return this.recordCashRefund(order, input, to, actorId, silent);

    const payment = order.payment?.providerPaymentId && PAID_PAYMENT.includes(order.payment.status) ? order.payment : null;
    if (!(REFUNDABLE_ORDER as readonly string[]).includes(order.status) || (!payment && creditStillIn(order) === 0)) {
      throw new ConflictException('This order has no payment that can be refunded.');
    }

    // 1. Reserve
    const reserved = await this.prisma.$transaction(async (tx) => {
      const locked = await lockOrder(tx, order.id);
      const online = payment ? await tx.payment.findUniqueOrThrow({ where: { id: payment.id } }) : null;
      const paid = creditStillIn(locked) + (online?.amount ?? 0);
      const before = await refundedSoFar(tx, order.id);
      const amount = refundAmount(paid - before, input);
      const split = splitRefund(amount, to, online ? online.amount - online.refundedAmount : 0);
      if (split.original > 0) await tx.payment.update({ where: { id: online!.id }, data: { refundedAmount: { increment: split.original } } });
      const refund = await tx.refund.create({
        data: {
          orderId: order.id,
          paymentId: split.original > 0 ? online!.id : null,
          amount,
          storeCredit: split.storeCredit,
          reason: input.reason,
          createdById: actorId,
          // All store credit: nothing to ask Razorpay, it's done
          status: split.original > 0 ? 'PENDING' : 'PROCESSED',
        },
      });
      if (split.original === 0) await this.finish(tx, locked, refund, { paid, before, input, actorId });
      return { refund, original: split.original, paid, before };
    });

    let saved = reserved.refund;
    if (reserved.original > 0) {
      // 2. Ask Razorpay
      let remote;
      try {
        remote = await this.razorpay.refund(payment!.providerPaymentId!, reserved.original, { reason: input.reason, orderNumber: order.number });
      } catch (err) {
        // 3. Undo the reservation
        await this.prisma.$transaction([
          this.prisma.payment.update({ where: { id: payment!.id }, data: { refundedAmount: { decrement: reserved.original } } }),
          this.prisma.refund.update({ where: { id: reserved.refund.id }, data: { status: 'FAILED' } }),
        ]);
        throw err instanceof BadGatewayException ? err : new BadGatewayException('The refund could not be made. Please try again.');
      }

      // Record the outcome
      saved = await this.prisma.$transaction(async (tx) => {
        const refund = await tx.refund.update({
          where: { id: reserved.refund.id },
          data: { providerRefundId: remote.id, status: remote.status === 'processed' ? 'PROCESSED' : remote.status === 'failed' ? 'FAILED' : 'PENDING' },
        });
        const updated = await tx.payment.findUniqueOrThrow({ where: { id: payment!.id } });
        await tx.payment.update({ where: { id: payment!.id }, data: { status: updated.refundedAmount === updated.amount ? 'REFUNDED' : 'PARTIALLY_REFUNDED' } });
        await this.finish(tx, order, refund, { paid: reserved.paid, before: reserved.before, input, actorId });
        return refund;
      });
    }

    this.logger.log({ orderId: order.id, refundId: saved.id, amount: saved.amount, storeCredit: saved.storeCredit, actorId }, 'Refund made');
    const view = toOrder(await this.prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: ORDER_INCLUDE }));
    if (!silent) await this.emails.enqueue(orderRefundedMessage(order.user.email, order.user.name, view, saved.amount, emailReason ?? '', null, saved.storeCredit));
    return toRefund(saved);
  }

  // Cash on delivery: the shopper paid the courier. Back to the original payment = the shop has
  // already paid them back outside the site, and this only RECORDS that (with a reference); or
  // to store credit. Either way it's done (PROCESSED) at once. Same rules as an online refund:
  // never more than was paid in total, restock only with a full refund. The ORDER row is locked
  // while the refunds so far are added up, so two admins can't both record the "last" refund.
  private async recordCashRefund(order: OrderRow, input: CreateRefund, to: RefundTo, actorId: string | null, silent: boolean): Promise<Refund> {
    const reference = input.reference;
    if (to === 'ORIGINAL' && !reference) {
      throw new ValidationFailedException([{ path: 'reference', message: 'is required for a cash-on-delivery order: how you paid it back, e.g. the UPI reference' }]);
    }
    const notPaid = () => new ConflictException('This cash-on-delivery order has not been paid, so there is nothing to refund. (It is paid when it is delivered.)');
    if (order.status !== 'DELIVERED' && order.status !== 'REFUNDED') throw notPaid();

    const saved = await this.prisma.$transaction(async (tx) => {
      const locked = await lockOrder(tx, order.id);
      if (locked.status === 'REFUNDED') throw new ConflictException('This order has already been refunded in full.');
      if (locked.status !== 'DELIVERED') throw notPaid();
      const before = await refundedSoFar(tx, order.id);
      const amount = refundAmount(order.total - before, input);
      const refund = await tx.refund.create({
        data: {
          orderId: order.id,
          amount,
          storeCredit: to === 'STORE_CREDIT' ? amount : 0,
          reason: input.reason,
          reference: to === 'ORIGINAL' ? reference! : null,
          status: 'PROCESSED',
          createdById: actorId,
        },
      });
      await this.finish(tx, locked, refund, { paid: order.total, before, input, actorId });
      return refund;
    });

    this.logger.log({ orderId: order.id, refundId: saved.id, amount: saved.amount, storeCredit: saved.storeCredit, actorId }, 'Cash-on-delivery refund recorded');
    const view = toOrder(await this.prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: ORDER_INCLUDE }));
    if (!silent) await this.emails.enqueue(orderRefundedMessage(order.user.email, order.user.name, view, saved.amount, input.reason, saved.reference, saved.storeCredit));
    return toRefund(saved);
  }

  // Razorpay's webhook confirms (or fails) a refund that was still pending
  // (and its store credit part and credit note, in the same transaction)
  async applyRemoteStatus(providerRefundId: string, status: 'processed' | 'failed'): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.refund.updateMany({
        where: { providerRefundId, status: 'PENDING' },
        data: { status: status === 'processed' ? 'PROCESSED' : 'FAILED' },
      });
      if (changed.count === 0 || status !== 'processed') return;
      const refund = await tx.refund.findUniqueOrThrow({ where: { providerRefundId }, select: { id: true } });
      await this.settle(tx, refund.id);
    });
  }

  // What every refund that went ahead does, in the transaction that records it: a full refund
  // moves the order to REFUNDED, the items go back on sale if asked, the store credit and credit
  // note once it's PROCESSED, and the audit trail. (A refund Razorpay refused changed nothing.)
  private async finish(
    tx: Prisma.TransactionClient,
    order: Pick<Order, 'id' | 'number' | 'status'>,
    refund: RefundRow,
    { paid, before, input, actorId }: { paid: number; before: number; input: CreateRefund; actorId: string | null },
  ): Promise<void> {
    const full = before + refund.amount === paid;
    if (full && order.status !== 'EXPIRED' && order.status !== 'CANCELLED' && order.status !== 'REFUNDED') {
      await tx.order.update({ where: { id: order.id }, data: { status: 'REFUNDED' } });
    }
    if (input.restock) await this.orders.restock(tx, order.id);
    await this.settle(tx, refund.id);
    const how = [
      refund.storeCredit > 0 ? `${refund.storeCredit === refund.amount ? '' : `${formatPrice(refund.storeCredit)} `}to store credit` : '',
      refund.reference ? `outside the shop, reference ${refund.reference}` : '',
    ].filter(Boolean).join(', ');
    // actorId null = the shop refunded by itself
    await this.audit.record(tx, {
      actorId,
      action: 'refund.create',
      entityType: 'order',
      entityId: order.number,
      summary: `${order.number}: refunded ${formatPrice(refund.amount)}${full ? ' (in full)' : ''}${how ? ` ${how}` : ''}${input.restock ? ', items restocked' : ''}. Reason: ${input.reason}`,
      changes: { refundedAmount: { from: before, to: before + refund.amount } },
    });
  }

  // A refund whose money is on its way: its store credit part goes to the shopper, and an
  // invoiced order gets a credit note. Once each (the callers claim the change to PROCESSED).
  private async settle(tx: Prisma.TransactionClient, refundId: string): Promise<void> {
    const refund = await tx.refund.findUniqueOrThrow({
      where: { id: refundId },
      select: { status: true, storeCredit: true, orderId: true, order: { select: { userId: true } }, storeCreditEntry: { select: { id: true } } },
    });
    if (refund.status !== 'PROCESSED') return;
    if (refund.storeCredit > 0 && !refund.storeCreditEntry) {
      await this.storeCredit.add(tx, refund.order.userId, refund.storeCredit, 'REFUND', { refundId });
    }
    await this.invoices.issueCreditNote(tx, refundId, new Date());
  }
}

type OrderRow = Order & { payment: Payment | null; user: { email: string; name: string } };

// Store credit spent on an order is part of what it paid, unless it already went back to the
// shopper (the order expired or was cancelled before it was paid)
const creditStillIn = (order: Pick<Order, 'status' | 'storeCreditUsed'>): number =>
  order.status === 'EXPIRED' || order.status === 'CANCELLED' ? 0 : order.storeCreditUsed;

// Locks the order row until the transaction ends, and reads it fresh
async function lockOrder(tx: Prisma.TransactionClient, orderId: string): Promise<Order> {
  await tx.$queryRaw`SELECT 1 FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
  return tx.order.findUniqueOrThrow({ where: { id: orderId } });
}

// Refunds that went ahead or may still (a failed one gave nothing back)
async function refundedSoFar(tx: Prisma.TransactionClient, orderId: string): Promise<number> {
  const so = await tx.refund.aggregate({ where: { orderId, status: { not: 'FAILED' } }, _sum: { amount: true } });
  return so._sum.amount ?? 0;
}

// How much to refund, out of what's left: everything if no amount was given
function refundAmount(remaining: number, input: CreateRefund): number {
  const amount = input.amount ?? remaining;
  if (remaining <= 0) throw new ConflictException('This order has already been refunded in full.');
  if (amount > remaining) throw new UnprocessableEntityException(`At most ${formatPrice(remaining)} can still be refunded.`);
  if (input.restock && amount !== remaining) throw new UnprocessableEntityException('Items can only be restocked with a full refund.');
  return amount;
}

const toRefund = (r: RefundRow): Refund => ({
  id: r.id,
  amount: r.amount,
  status: r.status,
  reason: r.reason,
  reference: r.reference,
  storeCredit: r.storeCredit,
  createdAt: r.createdAt.toISOString(),
});
