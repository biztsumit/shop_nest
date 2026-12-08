import { Controller, Delete, Get, HttpCode, NotFoundException, Param, Query } from '@nestjs/common';
import { assistantMissQuerySchema, type AssistantMissList } from '@shop/shared';
import { z } from 'zod';
import { Auth } from '../auth/auth.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';

// For the admin: what shoppers typed in the chat that it didn't understand, most often first,
// so its rules (and the product names) can grow. Words and counts only: see AssistantMiss.
@Auth('ADMIN')
@Controller('admin/assistant/misses')
export class AssistantMissesController {
  constructor(private readonly prisma: PrismaService) {}

  // GET /api/admin/assistant/misses?kind=NO_MATCH&limit=50
  @Get()
  async list(@Query({ schema: assistantMissQuerySchema }) query: z.infer<typeof assistantMissQuerySchema>): Promise<AssistantMissList> {
    const rows = await this.prisma.assistantMiss.findMany({
      where: query.kind ? { kind: query.kind } : {},
      orderBy: [{ count: 'desc' }, { lastSeenOn: 'desc' }, { phrase: 'asc' }],
      take: query.limit,
    });
    const day = (d: Date) => d.toISOString().slice(0, 10);   // a DATE comes back as UTC midnight
    return { data: rows.map((r) => ({ ...r, firstSeenOn: day(r.firstSeenOn), lastSeenOn: day(r.lastSeenOn) })) };
  }

  // Dealt with (a word added to the rules, a product renamed): off the list. Typed again, it
  // comes back, counted from 1.
  @Delete(':id')
  @HttpCode(204)
  async dismiss(@Param('id', { schema: z.uuid() }) id: string): Promise<void> {
    const { count } = await this.prisma.assistantMiss.deleteMany({ where: { id } });
    if (!count) throw new NotFoundException('No such entry');
  }
}
