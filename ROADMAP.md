# Roadmap

Built one step at a time. Each step: working code, tests, and what's new explained.

## Phase 1: Foundation
- [x] 1.1 Monorepo (npm workspaces + Turborepo): NestJS API, Next.js web, shared package; Prisma connected to PostgreSQL; health check end to end
- [x] 1.2 CI on GitHub Actions: typecheck, lint, tests (with a PostgreSQL service)
- [x] 1.3 API conventions: validation pipe using the shared zod schemas, one error format (exception filter), structured logging with request ids, security headers, rate limiting

## Phase 2: Catalog
- [x] 2.1 Prisma models + migrations: categories, products, variants (size/colour), images
- [x] 2.2 Public endpoints: product list with search, filters, sorting and cursor pagination; product by slug
- [x] 2.3 Seed script with realistic demo data

## Phase 3: Accounts
- [x] 3.1 Users: register, login, Argon2id password hashing, short-lived access token, AccessTokenGuard + @CurrentUser()
- [x] 3.2 Refresh tokens in httpOnly cookies (rotation, reuse detection, Origin check), logout and log out everywhere
- [x] 3.3 Roles: @Auth('ADMIN') (role checked in the database), make-admin script, admin user list and role changes (never zero admins)
- [x] 3.4 Email verification and password reset (queued emails)

## Phase 4: Cart and checkout
- [x] 4.1 Cart and addresses
- [x] 4.2 Orders in a database transaction: stock reservation, idempotency keys
- [x] 4.3 Coupons, wishlist and reviews

## Phase 5: Payments
- [x] 5.1 Razorpay: create payment, verify signature
- [x] 5.2 Webhooks and reconciliation; refunds
- [x] 5.3 Background jobs (expire unpaid orders, send emails)

## Phase 6: Storefront (Next.js)
- [x] 6.1 Design system from day one: tokens, light/dark, UI components
- [x] 6.2 Home, catalog with filters, product page with variant pickers
- [x] 6.3 Cart drawer, 3-step checkout, order tracking
- [x] 6.4 Account area, wishlist, reviews

## Phase 7: Admin
- [x] 7.1 Products and variants, orders, coupons
- [x] 7.2 Sales dashboard and reports

## Phase 8: Production
- [x] 8.1 Docker images and docker-compose
- [x] 8.2 Deployment (prepared, not deployed) (behind the host's load balancer, which must add X-Forwarded-For: see README "Client IPs")
- [x] 8.3 Observability: error tracking, metrics, tracing

## Phase 10: Closing the gaps
- [x] 10.1 Admin users page: search by name or email, filter by role, make or remove admins
- [x] 10.2 Product photo upload: signed direct uploads from the browser to Cloudinary (pasting URLs still works)
- [x] 10.3 Audit log: who changed what in the back office, and when (written in the same transaction as the change; append-only in the database); Activity page and History panels

## Phase 11: Features shoppers notice
- [x] 11.1 Back-in-stock alerts: "Email me when it's back" on sold-out variants; a job every 5 minutes emails each waiting shopper once
- [x] 11.2 Abandoned-cart reminders: one email per cart left for a day (confirmed emails, daytime only), with a one-click unsubscribe link and an account setting
- [x] 11.3 Cash on delivery: ₹49 fee, orders up to ₹5,000, confirmed emails only; CONFIRMED → shipped → delivered (paid when delivered); parcels refused at the door are marked returned (stock back); refunds paid outside the shop are recorded with a reference
- [x] 11.4 GST invoice PDF for paid orders: HSN code and GST rate per product; issued with the payment (COD: on delivery), numbered per financial year with no gaps; CGST+SGST or IGST by delivery state; append-only
- [x] 11.5 Shipping with Shiprocket: book from the order page (courier, tracking number, label, pickup; resumable, one active booking per order), cancel before pickup; tracking by webhook and a 30-minute check moves the order on (picked up → shipped, delivered → delivered/paid for COD, back at the shop → returned for COD); other couriers' tracking numbers typed by hand
- [x] 11.6 Better search: typos corrected against the shop's own words (letters added, dropped, changed or swapped; "tshirt" finds "T-shirt"), every word must match the name or category, the page says what it searched for; suggestions in the search box as you type (products and categories, keyboard and screen-reader friendly, still a plain form without JavaScript)

## Phase 12: After the sale
- [x] 12.1 Shopper returns: request from the order page within 7 days of delivery (items and how many, reason, note; the refund shown before sending: what was paid, coupon share off, delivery not refunded), cancel until approved; admin approves or rejects (with a reason, emailed); return pickup booked with Shiprocket (to the RETURN_TO_* address) and tracked like any parcel; received (by the courier's tracking, or by hand) puts the items back on sale; refund (online through Razorpay, cash on delivery recorded with a reference) with a credit note; one open return per order; Returns page in the admin
- [x] 12.1b Size exchanges: a return that sends out a replacement instead of refunding: each item swapped for a size or colour of the same product (or the same one), its stock set aside when asked for (back on sale if cancelled or rejected); once the parcel is back, the return is refunded to store credit (with its credit note) and a replacement order paid with it ships like any order (its own invoice, free delivery); a replacement can't cost more than what was paid, and a cheaper one leaves the difference in store credit; if the replacement can't be sent (removed from the shop meanwhile), the exchange ends as a refund to store credit
- [x] 12.2 Credit notes: issued with every refund of an invoiced order, once the money is on its way (cash on delivery: when recorded; online: when Razorpay confirms); a partial refund is shared between the invoice lines by what each has left, and together they never take back more or less tax than the invoice charged; their own series (CN2627-000001), numbered per financial year with no gaps; append-only; PDF, listed on the shopper and admin order pages
- [x] 12.3 Store credit: refunds can go to a shop wallet (instant, stays in the shop; the admin chooses, and the shopper chooses when asking for a return), with a credit note like any refund; spent at checkout with online payment (not cash on delivery), and an order it covers entirely is paid at once; an unpaid order that expires or is cancelled gives it back; money paid with store credit only ever goes back to store credit; an append-only history and a balance that can't go below zero; Store credit page in the account; used by exchanges (12.1b)
- [x] 12.4 Delivery estimate on the product page: PIN code → "Delivery by …" (packing days + the couriers' journey) and whether cash on delivery is available (Shiprocket serviceability, remembered per PIN code for 6 hours); the PIN code remembered in the browser; checkout shows the estimate for the chosen address, warns about PIN codes couriers don't serve, and offers no cash on delivery where couriers can't collect cash (the API refuses it too; a Shiprocket outage never blocks an order)

## Phase 13: Helping people buy
- [x] 13.1 Size guide (a chart per category, shown on the product page; a category without one uses its parent's; the picked size highlighted; written by the admin as simple text with a live preview on a new Categories page) and fit notes per product ("Runs small: we suggest a size up"); the demo shop has charts for tops, jeans and shoes
- [x] 13.2 Photos per colour: picking a colour shows its photos (the admin tags a photo with one of the product's colours; untagged photos show for every colour); the cart and orders show the photo of the colour bought
- [x] 13.3 Recommendations: "You may also like" (same category, similar price) and "Recently viewed", with no tracking service (in stock only, then the rest of the category's family; the recently viewed list stays in the shopper's browser, with a Clear button, on the product page and the home page)
- [x] 13.4 GSTIN at checkout: business buyers' invoices carry their GSTIN (input tax credit): checked for typos and against the delivery address's state as it's typed, filled in from the last business order; the invoice and its credit notes name the business, "Attn:" the person it's delivered to; an exchange's replacement order keeps it

## Phase 14: Running the shop
- [x] 14.1 Low-stock alerts; bulk CSV import and export of products and stock: each variant has its own "warn at" number (5 unless changed; in the product editor); admins with a confirmed email get one digest email (hourly, daytime) when variants fall to it, and again only after a restock above it; the dashboard lists them with links to the editor. Products export as a CSV, one row per variant (safe to open in Excel); an import is previewed first (what each row changes, every problem by line), then saved all at once or not at all; it updates stock, prices and details, adds variants and products (drafts unless the file says otherwise), never deletes, leaves out columns it doesn't have, and is in the audit log
- [ ] 14.2 Order updates on WhatsApp or SMS, next to email
- [x] 14.3 Browser tests with Playwright for the money paths: online payment (and a closed payment window), cash on delivery, admin booking the parcel, courier updates, search suggestions; a separate copy of the shop with fake Razorpay (faked in the browser too) and Shiprocket; in CI
- [ ] 14.4 Backups and a tested, documented database restore

## Phase 15: Claude for the admin (MCP server)
- [x] 15.1 A local MCP server (apps/mcp) that Claude Code or Claude Desktop starts over stdio: it calls the API logged in as an admin (never the database), keeps its token and logs in again only when needed; first tool `sales_report` (7, 30 or 90 days, amounts in rupees, compared with the period before); listed in the repository's .mcp.json; tests with a real MCP client in memory and a fake API
- [x] 15.2 More read-only tools: low stock, find and read orders, search and read products, returns waiting on the shop, recent activity (audit log); a "weekly shop summary" prompt; customers' emails masked and addresses cut to city, state and PIN code; shopper-written text quoted and labelled so it can't pass for instructions
- [x] 15.2b Sales for any dates: from and to (India dates, both included, up to 366 days, not after today) next to 7, 30 or 90 days, compared with as many days just before; in the API (report and orders CSV, named after the dates), a "Custom" range on the dashboard, and the MCP tool (refusals passed on field by field, so Claude corrects its dates)
- [x] 15.3 Admin API tokens in place of a password in .env: made on a new Admin → API tokens page (a name, read only or read and change, 30/90/365 days; shown once, only a hash stored), revoked there, last-used time; work only on admin routes and only while their owner is an admin, can't manage tokens themselves (that takes a real login); a new password or "log out everywhere" revokes them; made and revoked in the audit log; the MCP server uses SHOP_API_TOKEN
- [x] 15.4 Three careful changes from Claude: set_stock (a count or a restock), set_warn_at, set_product_status (on or off sale); nothing that moves money; each reads first and asks the admin "before → after" (an MCP elicitation form the model cannot answer, or the app's permission prompt), needs a "Read and change" token, and is in the audit log under its owner; stock is saved only if no order changed it meanwhile (new ifStock on the variant update: 409 otherwise)

## Phase 16: Shop assistant (a chat for shoppers, no AI service)
- [x] 16.1 A chat in the storefront's corner (not on admin or checkout) that finds products: the message is read with plain rules in @shop/shared (price words "under 2000", "between 500 and 1000", "2k", "1500 se kam"; the shop's own colour and size names; "on sale", "cheapest", "best rated"; filler words dropped) and answered by `POST /api/assistant/messages` from the public catalog, typos corrected as in search; it says back what it understood, loosens a search that finds nothing one step at a time and says what it dropped, links to the same list on the products page, and offers next steps as buttons (whole messages: each message stands alone); greetings, help and order questions get words and buttons; no paid service, no login, 30 messages a minute
- [x] 16.2 Add to cart from the chat: an Add button on each product it shows (straight in when one variant fits the colour and size asked for, otherwise the ones in stock to choose from), and typed requests ("add the maroon kurta size M to my cart", "put the blanket in my bag"): when they come down to one product and one variant in stock it is added, otherwise it asks which, with buttons that say so in full; adding goes through the cart itself (a guest's cart stays in the browser; stock and limits checked as on the product page); then "View cart" and "Checkout"
- [x] 16.3 Order status in the chat: a logged-in shopper asks "where is my order", "SN000173" or "my orders" and gets the order in words (items, total, where it is: paid, shipped with which courier and tracking number and the courier's latest word, delivered and until when a return can be asked for, any return's progress), with a link to it; only their own orders (through the same service as My orders: anyone else's number is "not found"); a guest is asked to log in and comes back to that order; the endpoint stays open to guests, but a bad or expired login is refused rather than taken for a guest, so the web app refreshes it. Short answers about delivery charges, returns and exchanges, and paying (cash on delivery: limit, fee, confirmed email), built from the same numbers checkout and returns use
- [x] 16.4 What shoppers typed that it didn't understand, counted without personal data, so the rules can grow: three kinds (nothing found, only part of the words found, not understood at all: the last now says "Sorry, I didn't understand that" before the help menu), one row per phrase counted up in one SQL statement; only words are kept (no numbers, so no phone or PIN code; email addresses and links are dropped before the message is even read; at most 6 words), and no user, address or time, just the India-time days first and last seen; rows not typed again for 90 days are deleted by the nightly clean-up. The admin sees them most often first on Admin → Chat (filter by kind, a link to try the search, Dismiss once dealt with), and through the MCP server's read-only `chat_misses` tool, the phrases labelled as shopper text
