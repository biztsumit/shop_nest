import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { adminReturnListSchema, RETURN_REASONS, returnStatusSchema, type AdminReturnSummary } from '@shop/shared';
import { z } from 'zod';
import type { ApiClient } from '../api-client.js';
import { list, maskEmail, money, plural, query, when } from '../format.js';
import { toolResult } from './result.js';

// list_returns: the admin Returns page (GET /api/admin/returns)

export function registerReturnTools(server: McpServer, api: ApiClient): void {
  server.registerTool(
    'list_returns',
    {
      title: 'Returns',
      description:
        'Return and exchange requests, newest first. "open" (the default) = still waiting on the shop: REQUESTED (to approve ' +
        'or reject), APPROVED (parcel on its way back), RECEIVED (to refund or exchange). Also: REFUNDED, EXCHANGED, REJECTED, ' +
        'CANCELLED. Use get_order with the order number for the items and the shopper\'s note.',
      inputSchema: { status: z.union([z.literal('open'), returnStatusSchema]).default('open') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ status }) => toolResult(async () => describeReturns(status, await api.get(`/admin/returns${query({ status })}`, adminReturnListSchema))),
  );
}

export function describeReturns(status: string, returns: AdminReturnSummary[]): string {
  if (!returns.length) return status === 'open' ? 'No open returns: nothing is waiting on the shop.' : `No ${status} returns.`;
  return [
    `${plural(returns.length, `${status} return`)}, newest first:`,
    ...list(
      returns.map(
        (r) =>
          `${r.number} for order ${r.orderNumber}: ${r.status}, ${r.resolution === 'EXCHANGE' ? 'exchange' : `refund ${money(r.refundAmount)}`}, ` +
          `${RETURN_REASONS[r.reason]}, ${plural(r.itemCount, 'item')}, ${r.customer.name} <${maskEmail(r.customer.email)}>, asked ${when(r.createdAt)}`,
      ),
    ),
  ].join('\n');
}
