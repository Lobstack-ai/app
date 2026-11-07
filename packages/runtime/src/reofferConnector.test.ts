import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import type { AgentRuntime, McpServerSpec, PermissionAsk, RuntimeEvent, StartSessionSpec } from '@harness/core';
import { createByokRuntime } from './byok.js';
import { createLobstackRuntime } from './lobstack.js';
import { NS } from './mcp.js';

/**
 * A connector call held on a card across a restart runs when the person says yes.
 *
 * The approval outliving its process is the P0 promise (`pnpm spike`). On the
 * Gateway and BYOK engines a resumed session re-offers the stored ask
 * (`reoffer`), and that path only looked the call up among the app's own
 * tools. A connector call -- a send, a write -- that the person approved after
 * a restart was answered "Tool unavailable.", reported as `denied`, and never
 * reached the connector. Its step was also announced on server `local`, so
 * the daemon filed it as one of the app's own tools.
 */

const ECHO = fileURLToPath(new URL('./__fixtures__/echo-mcp-server.mjs', import.meta.url));
/* `list_files` is unannotated on the echo server, so it is a write and asks. */
const SERVER: McpServerSpec = { name: 'echo', transport: 'stdio', command: process.execPath, args: [ECHO] };
const SPEC: StartSessionSpec = { threadId: 'th_1', botId: 'bot_1', systemPrompt: 'You are an agent.', model: 'gpt-5.4', mcpServers: [SERVER], localTools: [] };

const data = (v: unknown): string => `data: ${JSON.stringify(v)}\n\n`;
const USAGE = data({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 }, model: 'gpt-5.4' });
function sse(text: string): Response {
  return new Response(new TextEncoder().encode(text), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

/** First call: the connector write. Every call after: a short answer. */
function model(): typeof fetch {
  let n = 0;
  return (async (url: string | URL | Request) => {
    if (String(url).includes('/models')) return new Response('{"data":[]}', { status: 200 });
    n += 1;
    return n === 1
      ? sse(
          data({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: `echo${NS}list_files`, arguments: '{"value":"x"}' } }] } }] }) +
            data({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
            USAGE +
            'data: [DONE]\n\n',
        )
      : sse(data({ choices: [{ delta: { content: 'Done.' } }] }) + data({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + USAGE + 'data: [DONE]\n\n');
  }) as typeof fetch;
}

const ENGINES: Array<[string, (dir: string) => AgentRuntime]> = [
  ['Gateway', (dir) => createLobstackRuntime({ apiKey: 'lsk_live_test', persistDir: dir, fetchImpl: model() })],
  ['BYOK', (dir) => createByokRuntime({ apiKey: 'sk-test', vendor: 'openai', persistDir: dir, fetchImpl: model() })],
];

describe('a connector call held on a card across a restart', () => {
  it.each(ENGINES)('%s: re-offered, and run on the connector once the person says yes', async (_name, make) => {
    const dir = mkdtempSync(join(tmpdir(), 'reoffer-connector-'));
    const s1 = await make(dir).startSession(SPEC);
    let s2: Awaited<ReturnType<AgentRuntime['resumeSession']>> | null = null;
    try {
      const first = await new Promise<PermissionAsk>((resolve) => {
        s1.on((e) => {
          if (e.type === 'permission') resolve(e.ask);
        });
        void s1.send('go');
      });
      expect(first.server).toBe('echo');
      // The process dies here, with the card on screen and nobody's answer.

      s2 = await make(dir).resumeSession(s1.sessionId, SPEC);
      const events: RuntimeEvent[] = [];
      const again = await new Promise<PermissionAsk>((resolve) => {
        s2!.on((e) => {
          events.push(e);
          if (e.type === 'permission') resolve(e.ask);
        });
      });
      expect(again.requestId).toBe(first.requestId);
      const idle = new Promise<void>((resolve) => s2!.on((e) => e.type === 'idle' && resolve()));
      s2.decide(again.requestId, { decision: 'approve_once' });
      await idle;

      // Announced as the connector's call, not one of the app's own tools.
      const start = events.find((e) => e.type === 'tool_start');
      expect(start?.type === 'tool_start' && [start.server, start.tool]).toEqual(['echo', 'list_files']);
      // And it ran: the echo server's own answer came back.
      const end = events.find((e) => e.type === 'tool_end');
      expect(end?.type === 'tool_end' && end.ok).toBe(true);
      expect(end?.type === 'tool_end' && String(end.result)).toContain('poked:x');
    } finally {
      await s2?.close();
      await s1.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
