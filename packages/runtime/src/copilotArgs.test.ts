import { describe, expect, it, vi } from 'vitest';

import type { LocalToolSpec, RuntimeEvent } from '@harness/core';

import { createCopilotRuntime } from './copilot.js';

/*
 * The argument check on the Copilot engine (toolArgs.ts ParsedArgsGate). The
 * SDK reads the arguments and runs the loop, so the check sits where the SDK
 * lets us in: the call's start, its permission ask, its handler, its end. A
 * call that does not fit its schema must never produce an approval card, must
 * show as a failure, must carry `argCheck`, and the counts start again each turn.
 */

type Handler = (args: unknown, inv: { toolCallId: string }) => Promise<unknown>;
type Config = {
  onEvent: (e: unknown) => void;
  onPermissionRequest: (r: unknown) => Promise<unknown>;
  tools: Array<{ name: string; handler: Handler; skipPermission?: boolean }>;
};
const sdk = vi.hoisted(() => ({ config: null as Config | null, turn: null as (() => Promise<void>) | null }));

vi.mock('@github/copilot-sdk', () => ({
  RuntimeConnection: { forStdio: (opts: unknown) => ({ kind: 'stdio', ...(opts as object) }) },
  defineTool: (name: string, config: Record<string, unknown>) => ({ name, ...config }),
  CopilotClient: class {
    async start(): Promise<void> {}
    async stop(): Promise<unknown[]> {
      return [];
    }
    async createSession(config: Config) {
      sdk.config = config;
      return {
        sessionId: 'copilot_session_1',
        send: async () => {
          await sdk.turn?.();
          config.onEvent({ type: 'session.idle', data: {} });
          return 'msg_1';
        },
        abort: async () => undefined,
        disconnect: async () => undefined,
      };
    }
  },
}));

const SCHEMA = {
  type: 'object',
  properties: { table: { type: 'string' }, rows: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } } },
  required: ['table', 'rows'],
};

function tool(name: string, readOnly: boolean, ran: unknown[]): LocalToolSpec {
  return { name, description: name, parameters: SCHEMA, readOnly, handler: async (a) => (ran.push(a), { ok: true }) };
}

/** One call, the way the Copilot CLI drives it: start, the ask (unless skipped), the handler if allowed, the end. */
async function drive(id: string, name: string, args: unknown, s: { decide: (id: string, d: { decision: 'approve_once' }) => void }, asks: string[]): Promise<void> {
  const c = sdk.config!;
  const t = c.tools.find((x) => x.name === name)!;
  c.onEvent({ type: 'tool.execution_start', data: { toolCallId: id, toolName: name, arguments: args } });
  let allowed = true;
  if (!t.skipPermission) {
    const pending = c.onPermissionRequest({ kind: 'custom-tool', toolCallId: id, toolName: name, toolDescription: name, args });
    // Approve whatever card the ask put up.
    await Promise.resolve();
    for (const r of asks.splice(0)) s.decide(r, { decision: 'approve_once' });
    const result = (await pending) as { kind: string };
    allowed = result.kind === 'approve-once';
  }
  if (!allowed) {
    c.onEvent({ type: 'tool.execution_complete', data: { toolCallId: id, success: false, error: { message: 'The user rejected this tool call.' } } });
    return;
  }
  const out = (await t.handler(args, { toolCallId: id })) as { resultType?: string } | unknown;
  const failed = typeof out === 'object' && out !== null && (out as { resultType?: string }).resultType === 'failure';
  c.onEvent({ type: 'tool.execution_complete', data: { toolCallId: id, success: !failed, result: { content: 'x' } } });
}

describe('the Copilot engine', () => {
  it('refuses a call that fails its schema before any approval card, shows it failed, and records argCheck', async () => {
    const ran: unknown[] = [];
    const s = await createCopilotRuntime({}).startSession({
      threadId: 'th', botId: 'b', systemPrompt: '', model: 'gpt-5.4', mcpServers: [],
      localTools: [tool('add_rows', false, ran), tool('read_rows', true, ran)],
    });
    const events: RuntimeEvent[] = [];
    const asks: string[] = [];
    s.on((e) => {
      events.push(e);
      if (e.type === 'permission') asks.push(e.ask.requestId);
    });
    const feedback: unknown[] = [];
    const ask = sdk.config!.onPermissionRequest;
    sdk.config!.onPermissionRequest = async (r) => {
      const out = await ask(r);
      feedback.push(out);
      return out;
    };

    sdk.turn = async () => {
      await drive('c1', 'add_rows', { rows: [{ name: 'Acme' }] }, s, asks); // no table
      await drive('c2', 'add_rows', { table: 'Leads', rows: [{ name: 'Acme' }] }, s, asks); // the retry
      await drive('c3', 'read_rows', { table: 7, rows: [] }, s, asks); // read-only: no ask, the handler refuses
    };
    await s.send('add Acme');

    // Only the good call ran, and only it was put to the person.
    expect(ran).toEqual([{ table: 'Leads', rows: [{ name: 'Acme' }] }]);
    expect(events.filter((e) => e.type === 'permission')).toHaveLength(1);
    // The model was told what was wrong, through the refusal.
    expect(feedback[0]).toMatchObject({ kind: 'reject', feedback: expect.stringMatching(/"table" is required and was not sent/) });

    const starts = events.filter((e): e is Extract<RuntimeEvent, { type: 'tool_start' }> => e.type === 'tool_start');
    expect(starts.map((e) => [e.toolCallId, e.argCheck])).toEqual([['c1', 'invalid'], ['c2', 'retried'], ['c3', 'invalid']]);
    const ends = events.filter((e): e is Extract<RuntimeEvent, { type: 'tool_end' }> => e.type === 'tool_end');
    expect(ends.map((e) => [e.toolCallId, e.ok])).toEqual([['c1', false], ['c2', true], ['c3', false]]);
    expect(ends[0]!.error).toMatch(/did not match the tool’s parameters, so nothing ran: "table" is required/);
    expect(ends[2]!.error).toMatch(/table must be string/);
  });

  it('leaves the verdict to the ask when the start carries no arguments', async () => {
    const ran: unknown[] = [];
    const s = await createCopilotRuntime({}).startSession({
      threadId: 'th', botId: 'b', systemPrompt: '', model: 'gpt-5.4', mcpServers: [],
      localTools: [tool('add_rows', false, ran)],
    });
    const events: RuntimeEvent[] = [];
    s.on((e) => {
      events.push(e);
      if (e.type === 'permission') s.decide(e.ask.requestId, { decision: 'approve_once' });
    });
    sdk.turn = async () => {
      sdk.config!.onEvent({ type: 'tool.execution_start', data: { toolCallId: 'd1', toolName: 'add_rows' } });
      const answer = await sdk.config!.onPermissionRequest({ kind: 'custom-tool', toolCallId: 'd1', toolName: 'add_rows', toolDescription: '', args: { table: 'Leads', rows: [{ name: 'A' }] } });
      expect(answer).toMatchObject({ kind: 'approve-once' });
    };
    await s.send('add A');
    expect(events.filter((e) => e.type === 'permission')).toHaveLength(1);
    expect(events.find((e) => e.type === 'tool_start')).not.toHaveProperty('argCheck');
  });

  it('answers a read-only handler call with a failure result, and starts the counts again each turn', async () => {
    const ran: unknown[] = [];
    const s = await createCopilotRuntime({}).startSession({
      threadId: 'th', botId: 'b', systemPrompt: '', model: 'gpt-5.4', mcpServers: [],
      localTools: [tool('read_rows', true, ran)],
    });
    const handler = sdk.config!.tools[0]!.handler;
    const results: unknown[] = [];
    sdk.turn = async () => {
      results.push(await handler({ rows: [] }, { toolCallId: 'a1' }));
      results.push(await handler({ rows: [] }, { toolCallId: 'a2' }));
    };
    await s.send('one');
    sdk.turn = async () => {
      results.push(await handler({ rows: [] }, { toolCallId: 'b1' }));
    };
    await s.send('two');

    expect(ran).toEqual([]);
    expect(results.map((r) => (r as { resultType: string }).resultType)).toEqual(['failure', 'failure', 'failure']);
    const text = results.map((r) => (r as { textResultForLlm: string }).textResultForLlm);
    expect(text[0]).toMatch(/did not match the tool's parameters, so nothing ran/);
    expect(text[1]).toMatch(/still did not match/);
    // A new turn: the first failure is the retry again, not "stop".
    expect(text[2]).not.toMatch(/still did not match/);
  });
});
