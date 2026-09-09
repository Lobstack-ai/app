/**
 * The MCP client the daemon never had.
 *
 * Every connector in the catalogue is an MCP server — GitHub, Slack, Postgres,
 * Drive, Linear, Notion, Stripe, the filesystem, and whatever a user points
 * `stdio-mcp` or `http-mcp` at. Until now the only thing that could talk to one
 * was the Copilot SDK, which spawns and supervises them itself. That is why the
 * Gateway engine shipped with connectors disabled: this repository contained an
 * MCP *server* (packages/browser) and no client at all.
 *
 * So this is the missing half. It is deliberately small and owns four things:
 *
 *   1. Connecting. stdio spawns a command, http speaks Streamable HTTP and
 *      falls back to SSE for servers that predate it — that fallback is not
 *      optional, because a good share of deployed servers are still on the old
 *      transport and a client without it simply cannot reach them.
 *   2. Namespacing. Two servers may both expose `search`, so a tool is
 *      addressed as `server__tool` on the wire and split back apart on the way
 *      out. The separator is a double underscore because OpenAI's function-name
 *      grammar allows it and vendors' own tool names frequently contain one
 *      underscore already.
 *   3. Read-only-ness. Taken from the server's own `readOnlyHint` annotation,
 *      never inferred from the name. A tool called `list_files` can still
 *      delete one, and an unannotated tool is assumed dangerous — the whole
 *      approval model rests on this being conservative.
 *   4. Not taking the session down. A connector that will not start, times out,
 *      or dies mid-session is a degraded workspace, not a dead one: it is
 *      recorded and the remaining tools keep working.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';

import type { McpServerSpec } from '@harness/core';

/** Wire separator between a server name and its tool. */
export const NS = '__';

const CONNECT_TIMEOUT_MS = 20_000;
const CALL_TIMEOUT_MS = 120_000;

export interface McpTool {
  /** `server__tool`, the name the model sees. */
  wireName: string;
  server: string;
  tool: string;
  description: string;
  parameters: Record<string, unknown>;
  /** From the server's own annotation. Absent means "assume it writes". */
  readOnly: boolean;
}

export interface McpServerStatus {
  name: string;
  connected: boolean;
  toolCount: number;
  error?: string;
}

/** A tool name is only valid to a provider if it matches this. */
function safeName(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
}

export function splitWireName(wire: string): { server: string; tool: string } | null {
  const i = wire.indexOf(NS);
  if (i <= 0) return null;
  return { server: wire.slice(0, i), tool: wire.slice(i + NS.length) };
}

/**
 * Flatten an MCP tool result into something a chat model can read.
 *
 * The protocol returns an array of typed content blocks. Text goes through as
 * text; anything else is named rather than dropped, because a model told
 * "[image]" can say so, and a model handed `{}` will confidently invent what
 * was in it.
 */
export function flattenToolResult(result: unknown): string {
  const r = result as { content?: unknown[]; isError?: boolean; structuredContent?: unknown };
  if (r?.structuredContent !== undefined && !Array.isArray(r.content)) {
    return JSON.stringify(r.structuredContent);
  }
  if (!Array.isArray(r?.content)) return JSON.stringify(result ?? null);

  const parts = r.content.map((block) => {
    const b = block as { type?: string; text?: string; mimeType?: string; uri?: string };
    if (b?.type === 'text' && typeof b.text === 'string') return b.text;
    if (b?.type === 'image') return `[image${b.mimeType ? ` ${b.mimeType}` : ''}]`;
    if (b?.type === 'audio') return `[audio${b.mimeType ? ` ${b.mimeType}` : ''}]`;
    if (b?.type === 'resource_link' && b.uri) return `[resource ${b.uri}]`;
    if (b?.type === 'resource') return `[embedded resource]`;
    return JSON.stringify(block);
  });
  const text = parts.join('\n').trim();
  return r.isError ? `Error: ${text || 'the tool reported a failure'}` : text;
}

interface Connected {
  spec: McpServerSpec;
  client: Client;
  tools: McpTool[];
}

/**
 * Every connector for one session, connected once and shared by its turns.
 *
 * Owned by the session rather than the runtime: a connector's subprocess holds
 * the credentials of whoever opened the thread, and two bots must not share
 * one. `close()` is what stops a workspace leaking child processes.
 */
export class McpPool {
  private readonly servers = new Map<string, Connected>();
  private readonly failures = new Map<string, string>();
  private closed = false;

  static async connect(
    specs: McpServerSpec[],
    onNote?: (message: string) => void,
  ): Promise<McpPool> {
    const pool = new McpPool();
    // In parallel: a slow connector must not delay the others, and a stdio
    // server that never starts should cost one timeout, not N of them.
    await Promise.all(specs.map((s) => pool.add(s, onNote)));
    return pool;
  }

  private async add(spec: McpServerSpec, onNote?: (m: string) => void): Promise<void> {
    const name = safeName(spec.name);
    try {
      const client = new Client(
        { name: 'lob-bot', version: '1.0.0' },
        { capabilities: {} },
      );
      await client.connect(await transportFor(spec), { timeout: CONNECT_TIMEOUT_MS });

      const listed = await client.listTools({}, { timeout: CONNECT_TIMEOUT_MS });
      const allow = spec.tools ? new Set(spec.tools) : null;

      const tools: McpTool[] = (listed.tools ?? [])
        .filter((t) => !allow || allow.has(t.name))
        .map((t) => ({
          wireName: `${name}${NS}${safeName(t.name)}`,
          server: name,
          tool: t.name,
          description: t.description ?? `${t.name} on ${name}`,
          parameters: (t.inputSchema as Record<string, unknown>) ?? {
            type: 'object',
            properties: {},
          },
          // `readOnlyHint` is the server's own claim about its tool. Absent is
          // treated as "writes", which is the safe direction to be wrong in.
          readOnly: t.annotations?.readOnlyHint === true,
        }));

      this.servers.set(name, { spec, client, tools });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.failures.set(name, message);
      onNote?.(`connector "${name}" did not start: ${message}`);
    }
  }

  tools(): McpTool[] {
    return [...this.servers.values()].flatMap((s) => s.tools);
  }

  status(): McpServerStatus[] {
    return [
      ...[...this.servers.entries()].map(([name, s]) => ({
        name,
        connected: true,
        toolCount: s.tools.length,
      })),
      ...[...this.failures.entries()].map(([name, error]) => ({
        name,
        connected: false,
        toolCount: 0,
        error,
      })),
    ];
  }

  find(wireName: string): McpTool | undefined {
    return this.tools().find((t) => t.wireName === wireName);
  }

  /**
   * Call a tool and return text for the model.
   *
   * Never throws: a connector failing mid-turn is a tool result the model can
   * read and route around, not an exception that ends the conversation. That is
   * the same reason a denied approval comes back as text rather than a throw.
   */
  async call(wireName: string, args: unknown): Promise<{ ok: boolean; text: string }> {
    if (this.closed) return { ok: false, text: 'Error: the session is closed.' };
    const tool = this.find(wireName);
    if (!tool) return { ok: false, text: `Error: no connector tool named ${wireName}.` };
    const entry = this.servers.get(tool.server);
    if (!entry) return { ok: false, text: `Error: connector ${tool.server} is not connected.` };

    try {
      const result = await entry.client.callTool(
        { name: tool.tool, arguments: (args ?? {}) as Record<string, unknown> },
        undefined,
        { timeout: CALL_TIMEOUT_MS },
      );
      const text = flattenToolResult(result);
      return { ok: !(result as { isError?: boolean }).isError, text };
    } catch (err) {
      return { ok: false, text: `Error: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all(
      [...this.servers.values()].map((s) =>
        s.client.close().catch(() => undefined),
      ),
    );
    this.servers.clear();
  }
}

/**
 * Build a transport for one spec.
 *
 * HTTP tries Streamable HTTP first and falls back to SSE. The two are not
 * negotiable at the protocol level — a server speaks one — and the only way to
 * tell is to try. Servers written before the 2025-03-26 revision are still
 * common, so a client without the fallback silently cannot reach a large part
 * of the ecosystem.
 */
async function transportFor(spec: McpServerSpec) {
  if (spec.transport === 'http') {
    if (!spec.url) throw new Error('an http connector needs a url');
    const url = new URL(spec.url);
    const requestInit = spec.headers ? { headers: spec.headers } : undefined;
    try {
      const streamable = new StreamableHTTPClientTransport(url, { requestInit });
      await streamable.start();
      await streamable.close();
      return new StreamableHTTPClientTransport(url, { requestInit });
    } catch {
      return new SSEClientTransport(url, { requestInit });
    }
  }

  if (!spec.command) throw new Error('a stdio connector needs a command');
  return new StdioClientTransport({
    command: spec.command,
    args: spec.args ?? [],
    // The child inherits nothing by default in the SDK's safe-env mode; the
    // spec's env is what the connector was configured with, and PATH has to be
    // there or `npx` cannot be found.
    env: { ...(process.env.PATH ? { PATH: process.env.PATH } : {}), ...(spec.env ?? {}) },
    ...(spec.cwd ? { cwd: spec.cwd } : {}),
    // Piped, not inherited: a connector writing to stderr must not interleave
    // with the daemon's own log stream, which is parsed as JSON lines.
    stderr: 'pipe',
  });
}
