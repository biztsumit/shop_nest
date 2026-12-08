import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { assistantMissKindSchema, assistantMissListSchema, type AssistantMissKind, type AssistantMissList } from '@shop/shared';
import { z } from 'zod';
import type { ApiClient } from '../api-client.js';
import { list, plural, query, shopperText } from '../format.js';
import { toolResult } from './result.js';

// chat_misses: what shoppers typed in the storefront chat that it didn't understand
// (GET /api/admin/assistant/misses)

const KIND: Record<AssistantMissKind, string> = {
  NO_MATCH: 'nothing found',
  PARTIAL: 'only part of it found',
  UNCLEAR: 'not understood',
};

export function registerAssistantTools(server: McpServer, api: ApiClient): void {
  server.registerTool(
    'chat_misses',
    {
      title: 'What the shop chat did not understand',
      description:
        'What shoppers typed in the storefront chat (a rule-based assistant, no AI) that it could not answer well, most often ' +
        'first: NO_MATCH (searched, no product matched), PARTIAL (no product had all the words), UNCLEAR (nothing it could read). ' +
        'Useful for spotting products shoppers call by another name, or words the chat should learn. Words and counts only: ' +
        'no numbers, emails or links, and not who typed it.',
      inputSchema: {
        kind: assistantMissKindSchema.optional(),
        limit: z.number().int().min(1).max(100).default(30),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (input) => toolResult(async () => describeMisses(await api.get(`/admin/assistant/misses${query(input)}`, assistantMissListSchema))),
  );
}

export function describeMisses({ data }: AssistantMissList): string {
  if (!data.length) return 'Nothing: the shop chat has understood everything shoppers typed (or every entry was dismissed).';
  const days = (from: string, to: string) => (from === to ? `on ${from}` : `${from} to ${to}`);
  return [
    `${plural(data.length, 'phrase')} the shop chat did not understand, most often first:`,
    ...list(data.map((m) => `${shopperText(m.phrase)}: ${KIND[m.kind]}, ${plural(m.count, 'time')}, ${days(m.firstSeenOn, m.lastSeenOn)}`)),
  ].join('\n');
}
