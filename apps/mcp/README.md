# shop-nest MCP server

Lets a shop admin ask Claude about the shop ("How were sales this week?"). It runs on the
admin's own machine, started by Claude Code or Claude Desktop, and talks to the API with an
admin API token, so every check still applies (admin routes only, read only unless the token
was made for changes). It never touches the database itself, and never sees a password.

```
Claude ──stdin/stdout (MCP)──▶ apps/mcp ──HTTP──▶ apps/api /api/admin/* ──▶ PostgreSQL
```

## Tools

| Tool | What it answers | API |
|---|---|---|
| `sales_report` (days: 7, 30 or 90) | net sales, refunds, orders, best sellers, order statuses, low stock, per day; compared with the period before | `GET /admin/reports/sales` |
| `low_stock` | variants at or under their "warn at" number (the 20 lowest, and the total) | `GET /admin/reports/sales` |
| `find_orders` (status, search, limit, cursor) | orders, newest first; search by order number or part of an email | `GET /admin/orders` |
| `get_order` (number) | one order: dates, items, totals, payment, refunds, parcel, returns | `GET /admin/orders/:number` |
| `search_products` (search, status, limit, cursor) | products with status, category, price, stock and id | `GET /admin/products` |
| `get_product` (id) | every variant: price, "was" price, stock, "warn at", SKU | `GET /admin/products/:id` |
| `list_returns` (status, default "open") | returns and exchanges waiting on the shop | `GET /admin/returns` |
| `recent_activity` (entityType, entityId, limit, cursor) | the audit log: who changed what, when | `GET /admin/audit` |

All tools are read-only. One prompt, **`weekly_summary`** (in Claude Code: type `/` and look
for shop-nest), asks for a short weekly summary with a to-do list built from these tools.

**Privacy:** customers' emails come out masked (`r***@gmail.com`), and an order's address only
as city, state and PIN code. Text shoppers wrote (a return note) is quoted and labelled
"(written by the shopper)", and the server tells the model never to follow instructions in it.

## Set up

1. In the shop, as an admin: **Admin → API tokens → New token** (read only is enough). Copy it:
   it is shown once.
2. `cp apps/mcp/.env.example apps/mcp/.env` and set `SHOP_API_TOKEN=shn_…`
3. `npm run build -w @shop/mcp` (Claude runs the built `dist/index.js`; build again after changes)
4. Start the API (`npm run dev`)

**Claude Code:** the repository's `.mcp.json` already lists the server. Start `claude` in the
repository, approve `shop-nest` when asked, and check `/mcp` shows it connected.

**Claude Desktop:** add to `claude_desktop_config.json` (absolute paths):

```json
{
  "mcpServers": {
    "shop-nest": {
      "command": "node",
      "args": ["--env-file=C:/Projects/shop-nest/apps/mcp/.env", "C:/Projects/shop-nest/apps/mcp/dist/index.js"]
    }
  }
}
```

## Trying it without Claude

`npm run inspect -w @shop/mcp` opens the MCP Inspector in the browser: connect, open
Tools, run `sales_report`.

## Things to know

- **stdout belongs to the protocol.** A `console.log` anywhere breaks the connection; log with
  `console.error` (stderr).
- **Money:** the API counts in paise. Tools return text with amounts already in rupees
  (`formatPrice`), so the model can't be off by 100.
- **The token** stops working when it runs out, is revoked (Admin → API tokens), when its owner
  changes their password or logs out everywhere, or stops being an admin. Tools then say so and
  how to make a new one.
- **Tests** (`npm test -w @shop/mcp`) connect a real MCP client to the server in memory, with a
  fake API behind it.
