import { Injectable } from '@nestjs/common';
import type { StoreCredit } from '@shop/shared';
import type { Prisma, StoreCreditKind } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

type Db = Prisma.TransactionClient;

// A shopper's store credit: a balance on their user row, and a history line for every change.
// Both are always written in the SAME transaction (by the methods below, and nothing else), so
// the balance is always the history added up.
@Injectable()
export class StoreCreditService {
  constructor(private readonly prisma: PrismaService) {}

  // The balance and the latest 50 changes, newest first
  async get(userId: string): Promise<StoreCredit> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        storeCredit: true,
        storeCreditEntries: { orderBy: { id: 'desc' }, take: 50, include: { order: { select: { number: true } }, refund: { select: { order: { select: { number: true } } } } } },
      },
    });
    return {
      balance: user.storeCredit,
      entries: user.storeCreditEntries.map((e) => ({
        amount: e.amount,
        balanceAfter: e.balanceAfter,
        kind: e.kind,
        orderNumber: e.order?.number ?? e.refund?.order.number ?? null,
        createdAt: e.createdAt.toISOString(),
      })),
    };
  }

  // Adds `amount` paise (a refund, or credit back from an order that wasn't paid)
  async add(db: Db, userId: string, amount: number, kind: Exclude<StoreCreditKind, 'ORDER_PAYMENT'>, ref: { orderId?: string; refundId?: string }): Promise<void> {
    if (amount <= 0) return;
    const [row] = await db.$queryRaw<Array<{ balance: number }>>`
      UPDATE users SET store_credit = store_credit + ${amount} WHERE id = ${userId}::uuid RETURNING store_credit AS balance`;
    await db.storeCreditEntry.create({ data: { userId, amount, balanceAfter: row!.balance, kind, orderId: ref.orderId ?? null, refundId: ref.refundId ?? null } });
  }

  // Spends up to `max` paise on order `orderId`: as much as the shopper has. Returns how much.
  // One UPDATE reads and lowers the balance, holding the row's lock: two checkouts at once
  // can't both spend the same credit.
  async spendUpTo(db: Db, userId: string, max: number, orderId: string): Promise<number> {
    if (max <= 0) return 0;
    const [row] = await db.$queryRaw<Array<{ spent: number; balance: number }>>`
      UPDATE users u SET store_credit = u.store_credit - LEAST(old.store_credit, ${max})
      FROM (SELECT store_credit FROM users WHERE id = ${userId}::uuid FOR UPDATE) old
      WHERE u.id = ${userId}::uuid
      RETURNING LEAST(old.store_credit, ${max}) AS spent, u.store_credit AS balance`;
    const spent = row?.spent ?? 0;
    if (spent > 0) await db.storeCreditEntry.create({ data: { userId, amount: -spent, balanceAfter: row!.balance, kind: 'ORDER_PAYMENT', orderId } });
    return spent;
  }

  // Spends exactly `amount` on order `orderId`, or nothing if the shopper no longer has it
  async spend(db: Db, userId: string, amount: number, orderId: string): Promise<boolean> {
    const [row] = await db.$queryRaw<Array<{ balance: number }>>`
      UPDATE users SET store_credit = store_credit - ${amount}
      WHERE id = ${userId}::uuid AND store_credit >= ${amount}
      RETURNING store_credit AS balance`;
    if (!row) return false;
    await db.storeCreditEntry.create({ data: { userId, amount: -amount, balanceAfter: row.balance, kind: 'ORDER_PAYMENT', orderId } });
    return true;
  }
}
