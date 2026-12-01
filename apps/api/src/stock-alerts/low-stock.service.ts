import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { EmailQueue } from '../email/email-queue.js';
import { lowStockMessage } from '../email/templates.js';
import { PrismaService } from '../prisma/prisma.service.js';

// How many variants one email lists by name (the rest are "…and 12 more")
const LISTED = 30;

// LOW-STOCK ALERTS for the shop's admins. Each variant has its own line ("warn me at 5 left");
// a variant that falls to it is emailed about ONCE, in one digest to every admin, and again
// only after it's been restocked above the line and falls again.
@Injectable()
export class LowStockService {
  private readonly logger = new Logger(LowStockService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emails: EmailQueue,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // THE JOB (hourly, daytime). Checking on a timetable catches stock falling by any route (orders,
  // an admin's edit, an import) without touching any of them. Returns how many variants the
  // email was about (0 = no email).
  async notifyLowStock(now = new Date()): Promise<number> {
    // `fields.lowStockAt` compares two columns of one row: "stock > low_stock_at"
    const line = this.prisma.productVariant.fields.lowStockAt;

    // Back above the line (restocked, or the line was lowered): the next fall is news again
    await this.prisma.productVariant.updateMany({ where: { lowStockAlertedAt: { not: null }, stock: { gt: line } }, data: { lowStockAlertedAt: null } });

    // Admins with a confirmed email (none: nothing is marked as sent, so nothing is missed)
    const admins = await this.prisma.user.findMany({ where: { role: 'ADMIN', emailVerifiedAt: { not: null } }, select: { email: true, name: true } });
    if (admins.length === 0) return 0;

    // CLAIMED in one statement ("mark as sent, only if not yet"): two runs at once can't both send
    const claimed = await this.prisma.productVariant.updateManyAndReturn({
      where: { lowStockAlertedAt: null, stock: { lte: line }, product: { status: 'ACTIVE' } },
      data: { lowStockAlertedAt: now },
      include: { product: { select: { name: true } } },
    });
    if (claimed.length === 0) return 0;

    const items = claimed
      .sort((a, b) => a.stock - b.stock || a.product.name.localeCompare(b.product.name))
      .slice(0, LISTED)
      .map((v) => {
        const choice = Object.values(v.options as Record<string, string>).join(', ');
        return { item: choice ? `${v.product.name} (${choice})` : v.product.name, stock: v.stock };
      });
    const link = `${this.config.get('WEB_ORIGIN', { infer: true })}/admin`;
    try {
      for (const admin of admins) {
        await this.emails.enqueue(lowStockMessage(admin.email, admin.name, items, claimed.length, link));
      }
    } catch (err) {
      // Not sent: unclaimed, so the next run tries again
      await this.prisma.productVariant.updateMany({ where: { id: { in: claimed.map((v) => v.id) }, lowStockAlertedAt: now }, data: { lowStockAlertedAt: null } });
      this.logger.error({ err }, 'Could not queue the low-stock email; will retry next run');
      return 0;
    }
    this.logger.log({ variants: claimed.length, admins: admins.length }, 'Low-stock email queued');
    return claimed.length;
  }
}
