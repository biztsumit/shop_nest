import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

// Asking the admin before a change.
//
// "form" (the default): MCP "elicitation", the server asks the PERSON a question through their
// app (a small form with Accept / Decline). The model can't answer it, so a confused or
// manipulated model can't approve a change on its own. If the app doesn't offer forms at all,
// the app's own "allow this tool?" prompt is what asks.
//
// "prompt" (SHOP_MCP_CONFIRM=prompt): never show a form; rely on the app's "allow this tool?"
// prompt. For apps that say they support forms but don't show them (they decline every change):
// Claude Code's VS Code panel, for one. Weaker: the prompt shows the tool's arguments rather than
// "before → after", and an "always allow" there lets every change through. So: never always-allow
// the change tools.

export type ConfirmMode = 'form' | 'prompt';
export type Confirmation = { approved: true; how: string } | { approved: false; reason: string };

const VIA_PROMPT = "approved in Claude's permission prompt";

export async function confirmChange(server: McpServer, question: string, mode: ConfirmMode): Promise<Confirmation> {
  if (mode === 'prompt') return { approved: true, how: `${VIA_PROMPT} (SHOP_MCP_CONFIRM=prompt)` };
  if (!server.server.getClientCapabilities()?.elicitation) {
    return { approved: true, how: `${VIA_PROMPT} (this app has no confirmation forms)` };
  }
  const answer = await server.server.elicitInput({
    mode: 'form',
    message: question,
    requestedSchema: { type: 'object', properties: {} },
  });
  return answer.action === 'accept'
    ? { approved: true, how: 'confirmed by you in the form' }
    : { approved: false, reason: answer.action === 'decline' ? 'you declined it' : 'the confirmation was cancelled' };
}

// "Not changed" in words, for every change tool. If no form ever appeared, the app may be
// declining forms on its own: say how to switch.
export const notChanged = (reason: string, what: string): string =>
  `Not changed (${reason}): ${what}. If no confirmation form appeared, this app may not show them: ` +
  'set SHOP_MCP_CONFIRM=prompt in apps/mcp/.env and reconnect.';

// SHOP_MCP_CONFIRM from the environment: "form" unless it says "prompt"
export const confirmModeFrom = (value: string | undefined): ConfirmMode => {
  if (value === undefined || value === '' || value === 'form') return 'form';
  if (value === 'prompt') return 'prompt';
  console.error(`shop-nest MCP: SHOP_MCP_CONFIRM="${value}" isn't "form" or "prompt": using "form"`);
  return 'form';
};
