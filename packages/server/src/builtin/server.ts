/**
 * The built-in connector servers, as one stdio MCP server.
 *
 *   node builtin-server.mjs --server=evm-wallet     LOBSTACK_WALLET_ADDRESSES, LOBSTACK_WALLET_LABEL
 *   node builtin-server.mjs --server=solana-wallet  (the same)
 *   node builtin-server.mjs --server=telegram       TELEGRAM_BOT_TOKEN
 *   node builtin-server.mjs --server=discord        DISCORD_BOT_TOKEN
 *   node builtin-server.mjs --server=onepassword    OP_SERVICE_ACCOUNT_TOKEN, LOBSTACK_ONEPASSWORD_WRITES
 *   node builtin-server.mjs --server=quickbooks     LOBSTACK_LOGIN_TOKEN, LOBSTACK_LOGIN_COMPANY, LOBSTACK_LOGIN_SANDBOX
 *   node builtin-server.mjs --server=salesforce     LOBSTACK_LOGIN_TOKEN, LOBSTACK_LOGIN_COMPANY (the customer's address)
 *   node builtin-server.mjs --server=ebay           LOBSTACK_LOGIN_TOKEN (and facebook-pages, instagram)
 *
 * Spawned by the daemon for the watch-only wallets and the Telegram and
 * Discord connectors (manager.ts, `builtinServerSpec`), which have no vendor
 * MCP server to run. Configuration arrives in the environment, never argv, so
 * a token is not in the process table.
 *
 * stdout is the protocol: every diagnostic goes to stderr.
 */

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { ebayTools } from './ebay.js';
import { discordTools, telegramTools } from './messaging.js';
import { facebookPagesTools, instagramTools } from './meta.js';
import { onePasswordTools, sdkClient, sdkGeneratePassword, wrapOnePasswordErrors } from './onepassword.js';
import { quickBooksTools } from './quickbooks.js';
import { salesforceTools } from './salesforce.js';
import { ToolError, defaultHttp, type BuiltinTool, type HttpOptions } from './tool.js';
import { evmWalletTools, parseWatchedAddresses, solanaWalletTools } from './wallet.js';

export const BUILTIN_SERVERS = ['evm-wallet', 'solana-wallet', 'telegram', 'discord', 'onepassword', 'quickbooks', 'ebay', 'facebook-pages', 'instagram', 'salesforce'] as const;
export type BuiltinServerName = (typeof BUILTIN_SERVERS)[number];

/** The tools one built-in server offers, from its name and environment. Throws a sentence on bad config. */
export function toolsFor(
  server: string,
  env: Record<string, string | undefined>,
  http: HttpOptions = defaultHttp(),
): BuiltinTool[] {
  switch (server) {
    case 'evm-wallet':
    case 'solana-wallet': {
      const chain = server === 'evm-wallet' ? 'evm' : 'solana';
      const parsed = parseWatchedAddresses(env.LOBSTACK_WALLET_ADDRESSES ?? '', chain);
      if (!parsed.ok) throw new Error(parsed.reason);
      const label = env.LOBSTACK_WALLET_LABEL?.trim() || 'wallet';
      const opts = { label, addresses: parsed.addresses, http };
      return chain === 'evm' ? evmWalletTools(opts) : solanaWalletTools(opts);
    }
    case 'telegram': {
      const token = env.TELEGRAM_BOT_TOKEN?.trim();
      if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not set.');
      return telegramTools({ token, http });
    }
    case 'discord': {
      const token = env.DISCORD_BOT_TOKEN?.trim();
      if (!token) throw new Error('DISCORD_BOT_TOKEN is not set.');
      return discordTools({ token, http });
    }
    case 'onepassword': {
      const token = env.OP_SERVICE_ACCOUNT_TOKEN?.trim();
      if (!token) throw new Error('OP_SERVICE_ACCOUNT_TOKEN is not set.');
      const tools = onePasswordTools({
        client: sdkClient({ token, version: env.LOBSTACK_VERSION?.trim() || '1.0.0' }),
        generatePassword: sdkGeneratePassword,
        writes: env.LOBSTACK_ONEPASSWORD_WRITES === '1',
      });
      return wrapOnePasswordErrors(tools, token);
    }
    case 'quickbooks':
    case 'ebay':
    case 'facebook-pages':
    case 'instagram':
    case 'salesforce': {
      const token = env.LOBSTACK_LOGIN_TOKEN?.trim();
      if (!token) throw new Error('LOBSTACK_LOGIN_TOKEN is not set.');
      if (server === 'quickbooks') return quickBooksTools({ token, company: env.LOBSTACK_LOGIN_COMPANY?.trim() ?? '', sandbox: env.LOBSTACK_LOGIN_SANDBOX === '1', http });
      if (server === 'salesforce') return salesforceTools({ token, address: env.LOBSTACK_LOGIN_COMPANY?.trim() ?? '', http });
      if (server === 'ebay') return ebayTools({ token, http });
      return server === 'instagram' ? instagramTools({ token, http }) : facebookPagesTools({ token, http });
    }
    default:
      throw new Error(`Unknown built-in server "${server}". Use one of ${BUILTIN_SERVERS.join(', ')}.`);
  }
}

/** One tool call, as the MCP result. A tool never throws past here. */
export async function callTool(
  tools: readonly BuiltinTool[],
  name: string,
  args: unknown,
): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }> {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return { content: [{ type: 'text', text: `There is no tool called ${name}.` }], isError: true };
  try {
    const input = args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
    return { content: [{ type: 'text', text: await tool.run(input) }] };
  } catch (err) {
    // Only our own sentences reach the model; anything unexpected is named, not quoted.
    const text = err instanceof ToolError ? err.message : `${name} failed unexpectedly.`;
    if (!(err instanceof ToolError)) console.error(`[lobstack-builtin] ${name}: ${err instanceof Error ? err.name : 'error'}`);
    return { content: [{ type: 'text', text }], isError: true };
  }
}

export function createBuiltinServer(server: string, tools: readonly BuiltinTool[]): Server {
  const mcp = new Server({ name: `lobstack-${server}`, version: '1.0.0' }, { capabilities: { tools: {} } });
  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: {
        readOnlyHint: t.readOnly,
        destructiveHint: !t.readOnly && t.irreversible === true,
        idempotentHint: t.readOnly,
        openWorldHint: true,
      },
    })),
  }));
  mcp.setRequestHandler(CallToolRequestSchema, async (req) => callTool(tools, req.params.name, req.params.arguments));
  return mcp;
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const server = (argv.find((a) => a.startsWith('--server=')) ?? '').slice('--server='.length);
  let tools: BuiltinTool[];
  try {
    tools = toolsFor(server, process.env);
  } catch (err) {
    console.error(`[lobstack-builtin] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }
  const mcp = createBuiltinServer(server, tools);
  await mcp.connect(new StdioServerTransport());
  console.error(`[lobstack-builtin] ${server}: ${tools.length} tools, ${tools.filter((t) => t.readOnly).length} read-only`);
}

/*
 * Only when this file is the process entry point (node, tsx, or the packaged
 * builtin-server.mjs), so a test can import it without a server appearing on
 * the runner's stdio. The daemon must never import this module: bundled into
 * daemon.mjs, "this file" would be the daemon.
 */
function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  void main().catch((err: unknown) => {
    console.error(`[lobstack-builtin] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
