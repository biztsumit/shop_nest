import { API_TOKEN_PREFIX, problemSchema } from '@shop/shared';
import type { z } from 'zod';

// Talks to the shop's API with an admin API token (made in the admin area: API tokens). The MCP
// server never touches the database itself: going through the API means the admin role, the
// token's limits (read only, admin routes only) and validation all still apply.
//
// Why a token and not the admin's password: it can only do what it was made for (a read-only one
// can't change anything), it runs out, and it can be revoked on its own without changing the
// password. There's no logging in either: every request just carries the token.

export type ApiClientOptions = {
  baseUrl: string;            // "http://localhost:4000/api"
  token: string;              // "shn_…"
  fetch?: typeof fetch;       // tests pass a fake
};

// An error worth showing to the admin as it is (Claude reads it and explains it)
export class ApiError extends Error {}

const SET_UP =
  'copy apps/mcp/.env.example to apps/mcp/.env and set SHOP_API_TOKEN to a token made in the shop\'s admin area ' +
  '(API tokens; read only is enough), then reconnect the server (/mcp in Claude Code).';

export class ApiClient {
  private readonly fetch: typeof fetch;

  constructor(private readonly options: ApiClientOptions) {
    this.fetch = options.fetch ?? globalThis.fetch;
  }

  // GET a path ("/admin/reports/sales?days=7") and check the answer has the shape we expect
  async get<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    const { token, baseUrl } = this.options;
    if (!token) throw new ApiError(`The shop-nest MCP server has no API token yet: ${SET_UP}`);
    if (!token.startsWith(API_TOKEN_PREFIX)) throw new ApiError(`SHOP_API_TOKEN doesn't look like a shop API token (they start with "${API_TOKEN_PREFIX}"): ${SET_UP}`);

    let res: Response;
    try {
      res = await this.fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
    } catch {
      throw new ApiError(`The shop's API isn't answering at ${baseUrl}. Is it running (npm run dev)?`);
    }
    if (res.status === 401) throw new ApiError(`${await describeFailure(res)}. To set up a new one: ${SET_UP}`);
    if (!res.ok) throw new ApiError(await describeFailure(res));
    return schema.parse(await res.json());
  }
}

// The API's errors are "Problem Details" ({ title, detail, ... }): use its own words
const describeFailure = async (res: Response): Promise<string> => {
  const problem = problemSchema.safeParse(await res.json().catch(() => null));
  return problem.success ? `${problem.data.detail} (HTTP ${res.status})` : `HTTP ${res.status}`;
};
