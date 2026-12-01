import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { ApiError } from '../api-client.js';

// Runs a tool and turns its text into an MCP result. If it fails, the result is marked
// isError with the reason in words: Claude reads that and tells the admin (an exception
// thrown from a tool would come out as a vaguer protocol error).
export async function toolResult(run: () => Promise<string>): Promise<CallToolResult> {
  try {
    return { content: [{ type: 'text', text: await run() }] };
  } catch (err) {
    // Our own errors are written for people; anything else (a bug, an unexpected answer) is
    // logged in full on stderr and described briefly
    if (!(err instanceof ApiError)) console.error(err);
    const text = err instanceof ApiError ? err.message : `Something went wrong: ${err instanceof Error ? err.message : String(err)}`;
    return { content: [{ type: 'text', text }], isError: true };
  }
}
