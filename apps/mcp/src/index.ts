#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ApiClient } from './api-client.js';
import { createServer } from './server.js';

// Started by Claude (Claude Code, Claude Desktop) as a child process. They talk over stdin and
// stdout using MCP messages (JSON-RPC), one per line.
//
// IMPORTANT: stdout belongs to the protocol. Anything else printed there (a console.log) breaks
// the connection. Logs go to stderr: console.error, which Claude keeps in its MCP log.

// Missing login details don't stop the server: if it exited, Claude would only show "connection
// closed". It starts anyway, and every tool answers with what to set up, which Claude passes on.
const api = new ApiClient({
  baseUrl: process.env.SHOP_API_URL ?? 'http://localhost:4000/api',
  email: process.env.SHOP_ADMIN_EMAIL ?? '',
  password: process.env.SHOP_ADMIN_PASSWORD ?? '',
});
await createServer(api).connect(new StdioServerTransport());
console.error('shop-nest MCP: ready');
