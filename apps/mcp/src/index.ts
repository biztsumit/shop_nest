#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ApiClient } from './api-client.js';
import { confirmModeFrom } from './confirm.js';
import { createServer } from './server.js';

// Started by Claude (Claude Code, Claude Desktop) as a child process. They talk over stdin and
// stdout using MCP messages (JSON-RPC), one per line.
//
// IMPORTANT: stdout belongs to the protocol. Anything else printed there (a console.log) breaks
// the connection. Logs go to stderr: console.error, which Claude keeps in its MCP log.

// A missing token doesn't stop the server: if it exited, Claude would only show "connection
// closed". It starts anyway, and every tool answers with what to set up, which Claude passes on.
const api = new ApiClient({
  baseUrl: process.env.SHOP_API_URL ?? 'http://localhost:4000/api',
  token: process.env.SHOP_API_TOKEN ?? '',
});
if (process.env.SHOP_ADMIN_PASSWORD) {
  console.error('shop-nest MCP: SHOP_ADMIN_EMAIL and SHOP_ADMIN_PASSWORD are no longer used. Remove them from apps/mcp/.env and set SHOP_API_TOKEN.');
}
// How changes are confirmed: "form" (default) or "prompt" (see confirm.ts)
const confirm = confirmModeFrom(process.env.SHOP_MCP_CONFIRM);
await createServer(api, { confirm }).connect(new StdioServerTransport());
console.error('shop-nest MCP: ready');
