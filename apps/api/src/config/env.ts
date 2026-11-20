import { z } from 'zod';
import { INDIAN_STATES, isValidGstin } from '@shop/shared';

// "KEY=" (an empty line in .env) means "not set"
const emptyToUndefined = (value: unknown) => (value === '' ? undefined : value);

// Every setting the API reads from the environment, checked ONCE at startup.
// A missing or malformed value stops the app immediately with a clear message, instead of
// failing later in some request (the same idea as src/config/env.ts in node-learning).
const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'must be a postgresql:// URL' }),
    // The web app's address: the only browser origin allowed to call this API (CORS)
    WEB_ORIGIN: z.url().default('http://localhost:4100'),
    // Signs the login tokens: whoever knows it can make tokens for ANY user. Long and random
    // (node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"), never committed.
    JWT_SECRET: z.string().min(32, 'must be at least 32 characters (a short secret can be guessed)'),
    // How long an access token works. Short: a stolen one is soon useless
    ACCESS_TOKEN_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
    // How long you stay logged in without visiting. Every refresh starts the count again.
    REFRESH_TOKEN_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    // How much the API logs. Left out: "info", or "silent" while testing
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
    // Requests per minute from one client (by IP address) before it gets 429 Too Many Requests
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(120),
    // The stricter limit on signing up and logging in (per minute, per IP address). Only the
    // browser tests raise it: their browser signs in from one address, many times a minute.
    AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(10),
    // Which proxies may tell us the client's real IP (X-Forwarded-For). Requests reach the API
    // through the Next.js server, so without this EVERY shopper would look like that one
    // server and share one rate limit. "loopback" = only proxies on this same machine.
    // A number (e.g. 1) = trust that many proxy hops, the usual setting behind a host's load balancer.
    TRUST_PROXY: z
      .string()
      .default('loopback')
      .transform((value) => (/^\d+$/.test(value) ? Number(value) : value)),

    // ---------- Email ----------
    // log: written to apps/api/.emails/*.html (development) · memory: kept for tests to read,
    // never sent · brevo: really sent, through Brevo's HTTP API
    EMAIL_TRANSPORT: z.enum(['log', 'memory', 'brevo']).default('log'),
    BREVO_API_KEY: z.string().optional(),
    EMAIL_FROM_ADDRESS: z.email().default('shop@example.com'),
    EMAIL_FROM_NAME: z.string().min(1).default('Shop'),
    // Send EVERY email to this one address instead (a safety net while developing with brevo)
    EMAIL_REDIRECT_TO: z.preprocess((v) => (v === '' ? undefined : v), z.email().optional()),

    // ---------- Background jobs ----------
    // Run the job WORKERS in this process. Jobs can always be queued; with several API servers
    // (or a separate worker process) you can choose which ones do the work.
    JOBS_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
    // Scheduled jobs (expire unpaid orders, reconcile payments, clean up). The e2e tests turn
    // them off and call the same functions directly, at moments they choose.
    JOB_SCHEDULES_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),

    // ---------- Orders ----------
    // How long an unpaid order holds its stock before it expires and the stock goes back on sale
    ORDER_PAYMENT_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(30),

    // ---------- Payments (Razorpay) ----------
    // From the Razorpay Dashboard → Account & Settings → API Keys. Test keys (rzp_test_...) take
    // pretend payments. Without keys the shop still works, but orders can't be paid online.
    RAZORPAY_KEY_ID: z.preprocess(emptyToUndefined, z.string().regex(/^rzp_(test|live)_\w+$/, 'must look like rzp_test_... or rzp_live_...').optional()),
    RAZORPAY_KEY_SECRET: z.preprocess(emptyToUndefined, z.string().min(8).optional()),
    // Set when creating the webhook in the Dashboard (Settings → Webhooks); signs every event
    RAZORPAY_WEBHOOK_SECRET: z.preprocess(emptyToUndefined, z.string().min(8).optional()),
    // Only changed by tests, which point it at a fake Razorpay server
    RAZORPAY_API_URL: z.url().default('https://api.razorpay.com'),

    // ---------- Product photos (Cloudinary) ----------
    // From the Cloudinary Console → Settings → API Keys. The browser uploads photos straight to
    // Cloudinary with a signature the API makes; the secret never leaves the API. Without these,
    // admins can still paste photo URLs.
    CLOUDINARY_CLOUD_NAME: z.preprocess(emptyToUndefined, z.string().regex(/^[\w-]+$/, 'must be the cloud name from the Cloudinary Console').optional()),
    CLOUDINARY_API_KEY: z.preprocess(emptyToUndefined, z.string().regex(/^\d+$/, 'must be the numeric API key').optional()),
    CLOUDINARY_API_SECRET: z.preprocess(emptyToUndefined, z.string().min(8).optional()),

    // ---------- GST invoices ----------
    // The seller on every invoice, exactly as registered for GST. All three or none: without them
    // the shop works, but no invoices are issued. The state comes from the GSTIN.
    SHOP_LEGAL_NAME: z.preprocess(emptyToUndefined, z.string().trim().min(2).max(200).optional()),
    SHOP_GSTIN: z.preprocess(emptyToUndefined, z.string().trim().toUpperCase().refine(isValidGstin, 'must be a valid 15-character GSTIN (check for typos)').optional()),
    // One line, as it should be printed: "12 MG Road, Bengaluru 560001"
    SHOP_ADDRESS: z.preprocess(emptyToUndefined, z.string().trim().min(10).max(300).optional()),
    // Starts every invoice number: INV → INV2627-000001 (GST allows 16 characters in all)
    INVOICE_PREFIX: z.string().regex(/^[A-Z]{1,4}$/, 'must be 1 to 4 capital letters').default('INV'),
    // Starts every credit note number (refunds of invoiced orders): CN → CN2627-000001. Its own
    // series, so it must differ from INVOICE_PREFIX
    CREDIT_NOTE_PREFIX: z.string().regex(/^[A-Z]{1,4}$/, 'must be 1 to 4 capital letters').default('CN'),

    // ---------- Shipping (Shiprocket) ----------
    // An API user from the Shiprocket panel (Settings → API → Configure → Create an API user: its
    // own email and password, not your login). Without them, admins mark orders shipped by hand.
    SHIPROCKET_EMAIL: z.preprocess(emptyToUndefined, z.email().optional()),
    SHIPROCKET_PASSWORD: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
    // The nickname of the pickup address in the panel (Settings → Pickup Addresses)
    SHIPROCKET_PICKUP_LOCATION: z.preprocess(emptyToUndefined, z.string().trim().min(1).max(50).default('Primary')),
    // Shiprocket sends it as the x-api-key header of every tracking webhook (Settings → API →
    // Webhooks). Without it, tracking still updates every 30 minutes by asking Shiprocket.
    SHIPROCKET_WEBHOOK_TOKEN: z.preprocess(emptyToUndefined, z.string().min(16, 'must be at least 16 characters').optional()),
    // Only changed by tests, which point it at a fake Shiprocket server
    SHIPROCKET_API_URL: z.url().default('https://apiv2.shiprocket.in'),
    // The PIN code of the pickup address: delivery estimates ("Delivery by Tue, 24 Nov") ask the
    // couriers about journeys from here. Without it (or without Shiprocket), no estimates.
    SHIPROCKET_PICKUP_PINCODE: z.preprocess(emptyToUndefined, z.string().regex(/^[1-9]\d{5}$/, 'must be a 6-digit PIN code').optional()),
    // Working days the shop takes to pack an order and hand it to the courier (added to estimates)
    DISPATCH_DAYS: z.coerce.number().int().min(0).max(10).default(1),
    // Where RETURN pickups take the parcel (your shop or warehouse). All six, or none: without
    // them, return pickups are arranged by hand (the admin marks the parcel received).
    RETURN_TO_NAME: z.preprocess(emptyToUndefined, z.string().trim().min(2).max(100).optional()),
    RETURN_TO_ADDRESS: z.preprocess(emptyToUndefined, z.string().trim().min(5).max(200).optional()),
    RETURN_TO_CITY: z.preprocess(emptyToUndefined, z.string().trim().min(2).max(60).optional()),
    RETURN_TO_STATE: z.preprocess(emptyToUndefined, z.enum(INDIAN_STATES).optional()),
    RETURN_TO_PINCODE: z.preprocess(emptyToUndefined, z.string().regex(/^[1-9]\d{5}$/, 'must be a 6-digit PIN code').optional()),
    RETURN_TO_PHONE: z.preprocess(emptyToUndefined, z.string().regex(/^[6-9]\d{9}$/, 'must be a 10-digit mobile number').optional()),

    // ---------- Observability ----------
    // GET /api/metrics (Prometheus) answers only with "Authorization: Bearer <this>". Not set:
    // the endpoint doesn't exist (404).
    METRICS_TOKEN: z.preprocess(emptyToUndefined, z.string().min(16, 'must be at least 16 characters').optional()),
    // Error tracking and tracing with Sentry, read by src/instrument.ts (which starts BEFORE the
    // app, so it reads process.env itself; listed here so a typo is caught at startup)
    SENTRY_DSN: z.preprocess(emptyToUndefined, z.url().optional()),
    SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.1),
  })
  .superRefine((env, ctx) => {
    if (env.EMAIL_TRANSPORT === 'brevo' && !env.BREVO_API_KEY) {
      ctx.addIssue({ code: 'custom', path: ['BREVO_API_KEY'], message: 'is required when EMAIL_TRANSPORT=brevo' });
    }
    // Both keys or neither: one without the other is always a mistake
    if (Boolean(env.RAZORPAY_KEY_ID) !== Boolean(env.RAZORPAY_KEY_SECRET)) {
      ctx.addIssue({ code: 'custom', path: ['RAZORPAY_KEY_SECRET'], message: 'RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET go together: set both or neither' });
    }
    const cloudinary = [env.CLOUDINARY_CLOUD_NAME, env.CLOUDINARY_API_KEY, env.CLOUDINARY_API_SECRET].filter(Boolean).length;
    if (cloudinary !== 0 && cloudinary !== 3) {
      ctx.addIssue({ code: 'custom', path: ['CLOUDINARY_API_SECRET'], message: 'CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET go together: set all three or none' });
    }
    if (Boolean(env.SHIPROCKET_EMAIL) !== Boolean(env.SHIPROCKET_PASSWORD)) {
      ctx.addIssue({ code: 'custom', path: ['SHIPROCKET_PASSWORD'], message: 'SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD go together: set both or neither' });
    }
    const seller = [env.SHOP_LEGAL_NAME, env.SHOP_GSTIN, env.SHOP_ADDRESS].filter(Boolean).length;
    const returnTo = [env.RETURN_TO_NAME, env.RETURN_TO_ADDRESS, env.RETURN_TO_CITY, env.RETURN_TO_STATE, env.RETURN_TO_PINCODE, env.RETURN_TO_PHONE].filter(Boolean).length;
    if (returnTo !== 0 && returnTo !== 6) {
      ctx.addIssue({ code: 'custom', path: ['RETURN_TO_ADDRESS'], message: 'RETURN_TO_NAME, _ADDRESS, _CITY, _STATE, _PINCODE and _PHONE go together: set all six or none' });
    }
    if (env.CREDIT_NOTE_PREFIX === env.INVOICE_PREFIX) {
      ctx.addIssue({ code: 'custom', path: ['CREDIT_NOTE_PREFIX'], message: 'must differ from INVOICE_PREFIX: credit notes are numbered in a series of their own' });
    }
    if (seller !== 0 && seller !== 3) {
      ctx.addIssue({ code: 'custom', path: ['SHOP_GSTIN'], message: 'SHOP_LEGAL_NAME, SHOP_GSTIN and SHOP_ADDRESS go together: set all three or none' });
    }
  })
  .transform((env) => ({ ...env, LOG_LEVEL: env.LOG_LEVEL ?? (env.NODE_ENV === 'test' ? 'silent' : 'info') }));

export type Env = z.infer<typeof envSchema>;

// ConfigModule calls this with the raw environment; what it returns becomes the config
export const validateEnv = (raw: Record<string, unknown>): Env => {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Invalid or missing settings in .env:\n${problems.join('\n')}`);
  }
  return result.data;
};
