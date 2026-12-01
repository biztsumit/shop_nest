import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ApiClient } from './api-client.js';
import { registerSalesTools } from './tools/sales.js';

// The server and its tools, without any transport: index.ts connects it to stdin/stdout,
// the tests connect it to an in-memory client.
export function createServer(api: ApiClient): McpServer {
  const server = new McpServer(
    { name: 'shop-nest', version: '0.0.1' },
    // Shown to the model when it connects: what this server is for
    { instructions: "Read-only tools for the shop-nest admin: the shop's sales, orders and stock. Amounts are in Indian rupees (₹)." },
  );
  registerSalesTools(server, api);
  return server;
}
