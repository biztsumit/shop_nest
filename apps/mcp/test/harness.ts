import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ApiClient } from '../src/api-client.js';
import { createServer } from '../src/server.js';

// A real MCP client talking to our server in memory: the same messages Claude would send.
// Behind the server, a fake API that records each request and answers from `answers`
// (keyed by path without the query string).

export type FakeApi = {
  requests: { method: string; path: string; auth: string | null }[];
  answers: Record<string, () => Response>;
};

export const problem = (status: number, detail: string) => ({ type: 'about:blank', title: 'Error', status, detail, instance: '/api', requestId: 'r1' });
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// A token as the admin area makes them: "shn_" + 43 characters
export const TOKEN = `shn_${'t'.repeat(43)}`;

export const fakeApi = (): FakeApi => ({ requests: [], answers: {} });

export async function connect(fake: FakeApi, token = TOKEN): Promise<Client> {
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const path = String(input).replace('http://api.test/api', '');
    fake.requests.push({ method: init?.method ?? 'GET', path, auth: new Headers(init?.headers).get('Authorization') });
    const answer = fake.answers[path.split('?')[0]!];
    return answer ? answer() : json(problem(404, 'Not found'), 404);
  };
  const api = new ApiClient({ baseUrl: 'http://api.test/api', token, fetch });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer(api).connect(serverSide);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
  return client;
}

export const text = (result: Awaited<ReturnType<Client['callTool']>>): string => (result.content as { text: string }[])[0]!.text;

// The API calls made: "GET /admin/orders?status=PAID"
export const calls = (fake: FakeApi): string[] => fake.requests.map((r) => `${r.method} ${r.path}`);
