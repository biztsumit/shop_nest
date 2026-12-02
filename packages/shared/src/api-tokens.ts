import { z } from "zod";

// ADMIN API TOKENS: for tools that call the admin API without a browser (the MCP server that
// lets an admin ask Claude about the shop). Instead of keeping an admin's password in a file,
// the tool keeps a token that:
//   - works only on admin routes, and only while its owner is still an admin
//   - can only READ (GET), unless made as a WRITE token
//   - runs out (30, 90 or 365 days), and can be revoked at any time
//   - can't make more tokens: that needs a real login
// The token is shown ONCE, when made. The database keeps only its SHA-256 hash.

// "shn_" + 43 characters: the prefix says what it is (and lets secret scanners spot one
// pasted somewhere it shouldn't be)
export const API_TOKEN_PREFIX = "shn_";

export const apiTokenScopeSchema = z.enum(["READ", "WRITE"]);
export const API_TOKEN_LIFETIMES = [30, 90, 365] as const;

// POST /api/admin/api-tokens
export const createApiTokenSchema = z.object({
  name: z.string().trim().min(1, "is required").max(60, "must be at most 60 characters"),   // "Claude on my laptop"
  scope: apiTokenScopeSchema,
  expiresInDays: z
    .number()
    .refine((d) => (API_TOKEN_LIFETIMES as readonly number[]).includes(d), "must be 30, 90 or 365")
    .default(90),
});

export const apiTokenSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  scope: apiTokenScopeSchema,
  hint: z.string(),                       // "shn_Ab3…": enough to tell tokens apart, not to use one
  createdAt: z.string(),
  expiresAt: z.string(),
  lastUsedAt: z.string().nullable(),      // to the minute
  revokedAt: z.string().nullable(),
});
export const apiTokenListSchema = z.array(apiTokenSchema);

// The answer to making one: the token itself, this one time only
export const createdApiTokenSchema = z.object({ token: z.string(), apiToken: apiTokenSchema });

export type ApiTokenScope = z.infer<typeof apiTokenScopeSchema>;
export type CreateApiToken = z.infer<typeof createApiTokenSchema>;
export type ApiToken = z.infer<typeof apiTokenSchema>;
export type CreatedApiToken = z.infer<typeof createdApiTokenSchema>;
