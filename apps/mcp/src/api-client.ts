import { authResponseSchema, problemSchema } from '@shop/shared';
import type { z } from 'zod';

// Talks to the shop's API as one admin. The MCP server never touches the database itself:
// going through the API means the admin role, rate limits and validation all still apply.
//
// Logging in: POST /api/auth/login gives an access token that works for a few minutes. We keep
// it and log in again shortly before it runs out (or if the API says 401). We don't use the
// refresh cookie: that's for browsers. Logins are rate limited (10 a minute), so we never log in
// for every call.

export type ApiClientOptions = {
  baseUrl: string;            // "http://localhost:4000/api"
  email: string;
  password: string;
  fetch?: typeof fetch;       // tests pass a fake
  now?: () => number;         // tests pass a clock
};

// An error worth showing to the admin as it is (Claude reads it and explains it)
export class ApiError extends Error {}

const RENEW_EARLY_MS = 30_000;   // log in again 30 seconds before the token runs out

export class ApiClient {
  private token: { value: string; expiresAt: number } | null = null;
  private readonly fetch: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly options: ApiClientOptions) {
    this.fetch = options.fetch ?? globalThis.fetch;
    this.now = options.now ?? Date.now;
  }

  // GET a path ("/admin/reports/sales?days=7") and check the answer has the shape we expect
  async get<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    let res = await this.send(path, await this.accessToken());
    if (res.status === 401) {
      // The token stopped working early (logged out everywhere, password changed): one retry
      this.token = null;
      res = await this.send(path, await this.accessToken());
    }
    if (!res.ok) throw new ApiError(await describeFailure(res));
    return schema.parse(await res.json());
  }

  private send(path: string, token: string): Promise<Response> {
    return this.call(path, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.now() < this.token.expiresAt - RENEW_EARLY_MS) return this.token.value;
    if (!this.options.email || !this.options.password) {
      throw new ApiError(
        'The shop-nest MCP server has no admin login yet: copy apps/mcp/.env.example to apps/mcp/.env, ' +
          'fill in SHOP_ADMIN_EMAIL and SHOP_ADMIN_PASSWORD, then reconnect the server (/mcp in Claude Code).',
      );
    }

    const res = await this.call('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: this.options.email, password: this.options.password }),
    });
    if (!res.ok) throw new ApiError(`Couldn't log in as ${this.options.email}: ${await describeFailure(res)}`);

    const { user, accessToken, expiresIn } = authResponseSchema.parse(await res.json());
    // Checked here so the admin gets a clear answer rather than a 403 on every tool
    if (user.role !== 'ADMIN') throw new ApiError(`${user.email} isn't an admin. Run: npm run make-admin -w @shop/api -- ${user.email}`);

    this.token = { value: accessToken, expiresAt: this.now() + expiresIn * 1000 };
    return accessToken;
  }

  private async call(path: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetch(`${this.options.baseUrl}${path}`, init);
    } catch {
      throw new ApiError(`The shop's API isn't answering at ${this.options.baseUrl}. Is it running (npm run dev)?`);
    }
  }
}

// The API's errors are "Problem Details" ({ title, detail, ... }): use its own words
const describeFailure = async (res: Response): Promise<string> => {
  const problem = problemSchema.safeParse(await res.json().catch(() => null));
  return problem.success ? `${problem.data.detail} (HTTP ${res.status})` : `HTTP ${res.status}`;
};
