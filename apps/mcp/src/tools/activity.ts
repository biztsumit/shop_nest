import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { auditEntityTypeSchema, auditEventSchema, pageSchema, type AuditEvent, type Page } from '@shop/shared';
import { z } from 'zod';
import type { ApiClient } from '../api-client.js';
import { list, maskEmailsIn, more, plural, query, when } from '../format.js';
import { toolResult } from './result.js';

// recent_activity: the audit log (GET /api/admin/audit): who changed what in the back office

export function registerActivityTools(server: McpServer, api: ApiClient): void {
  server.registerTool(
    'recent_activity',
    {
      title: 'Recent activity',
      description:
        'The audit log, newest first: who changed what in the back office and when (prices, stock, products, orders shipped, ' +
        'refunds, returns, coupons, reviews hidden, admins made). Narrow it to one thing with entityType and entityId: a ' +
        'product id (its variants\' changes are filed under it) or an order number (SN000123); returns, refunds and parcels ' +
        'are filed under their order.',
      inputSchema: {
        entityType: auditEntityTypeSchema.optional(),
        entityId: z.string().max(64).optional().describe('With entityType: which one'),
        limit: z.number().int().min(1).max(50).default(20),
        cursor: z.string().optional().describe('From "More results" in an earlier answer'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (input) => toolResult(async () => describeActivity(await api.get(`/admin/audit${query(input)}`, pageSchema(auditEventSchema)))),
  );
}

export function describeActivity({ data, nextCursor }: Page<AuditEvent>): string {
  if (!data.length) return 'Nothing in the activity log matches.';
  return [
    `${plural(data.length, 'event')}, newest first:`,
    // Admins are named in full: they're the shop's own staff, and "who did it" is the point
    ...list(data.map((e) => `${when(e.createdAt)}, ${e.actor?.name ?? 'the shop (automatic)'}: ${maskEmailsIn(e.summary)} [${e.entityType} ${e.entityId}]`)),
    ...more(nextCursor),
  ].join('\n');
}
