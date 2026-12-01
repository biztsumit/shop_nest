import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

// Prompts are ready-made requests the admin picks from a menu (in Claude Code: type / and
// look for "shop-nest"). Unlike tools, the admin starts them, not the model: they're a
// shortcut for a question asked often, written once so the answer is the same shape each week.

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    'weekly_summary',
    {
      title: 'Weekly shop summary',
      description: 'How the shop did this week, and what needs doing: sales, orders to ship, returns waiting, stock running out.',
    },
    () => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              'Give me a short weekly summary of the shop, using the shop-nest tools:',
              '1. sales_report for 7 days: net sales, orders and average order compared with the week before, and the best sellers.',
              '2. find_orders with status PAID and then CONFIRMED: orders waiting to be shipped. Point out any placed more than 2 days ago.',
              '3. list_returns (open): what is waiting on me, oldest first.',
              '4. low_stock: what is sold out, and what will be soon.',
              '',
              'Start with a three-line headline, then a short "To do" list in order of urgency. Keep it under 250 words.',
            ].join('\n'),
          },
        },
      ],
    }),
  );
}
