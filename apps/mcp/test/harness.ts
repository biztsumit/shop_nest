import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema, type ElicitResult } from '@modelcontextprotocol/sdk/types.js';
import { ApiClient } from '../src/api-client.js';
import type { ConfirmMode } from '../src/confirm.js';
import { createServer } from '../src/server.js';

// A real MCP client talking to our server in memory: the same messages Claude would send.
// Behind the server, a fake API that records each request and answers from `answers`, keyed by
// "PATCH /path" for a change, or by the path alone (without the query string) for a read.

export type FakeApi = {
  requests: { method: string; path: string; auth: string | null; body?: unknown }[];
  answers: Record<string, () => Response>;
};

export const problem = (status: number, detail: string) => ({ type: 'about:blank', title: 'Error', status, detail, instance: '/api', requestId: 'r1' });
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// A token as the admin area makes them: "shn_" + 43 characters
export const TOKEN = `shn_${'t'.repeat(43)}`;

export const fakeApi = (): FakeApi => ({ requests: [], answers: {} });

// How "the admin" answers confirmation forms: none = an app without them (Claude's own
// permission prompt is then what asks); otherwise what they click. `asked` collects the questions.
export type Admin = { answer?: ElicitResult['action']; asked: string[] };

export async function connect(fake: FakeApi, token = TOKEN, admin?: Admin, confirm: ConfirmMode = 'form'): Promise<Client> {
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const path = String(input).replace('http://api.test/api', '');
    const method = init?.method ?? 'GET';
    fake.requests.push({ method, path, auth: new Headers(init?.headers).get('Authorization'), ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    const answer = fake.answers[`${method} ${path}`] ?? (method === 'GET' ? fake.answers[path.split('?')[0]!] : undefined);
    return answer ? answer() : json(problem(404, 'Not found'), 404);
  };
  const api = new ApiClient({ baseUrl: 'http://api.test/api', token, fetch });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer(api, { confirm }).connect(serverSide);
  const client = new Client({ name: 'test', version: '0' }, admin?.answer ? { capabilities: { elicitation: {} } } : {});
  if (admin?.answer) {
    client.setRequestHandler(ElicitRequestSchema, (request) => {
      admin.asked.push(request.params.message);
      return { action: admin.answer! };
    });
  }
  await client.connect(clientSide);
  return client;
}

export const text = (result: Awaited<ReturnType<Client['callTool']>>): string => (result.content as { text: string }[])[0]!.text;

// The API calls made: "GET /admin/orders?status=PAID"
export const calls = (fake: FakeApi): string[] => fake.requests.map((r) => `${r.method} ${r.path}`);
