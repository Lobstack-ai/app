import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import type { AgentRuntime, McpServerSpec, PermissionAsk, PermissionDecision, RuntimeEvent, StartSessionSpec } from '@harness/core';
import { createByokRuntime } from './byok.js';
import { createLobstackRuntime } from './lobstack.js';
import { NS } from './mcp.js';
import { callFingerprint, recheckReoffered } from './wire.js';

/**
 * A connector call held on a card across a restart (`reoffer`, Gateway and BYOK).
 *
 * The approval outliving its process is the P0 promise (`pnpm spike`). The
 * re-offered call runs on its connector once the person says yes, with
 * exactly the arguments on the card, and only while the connector's tool is
 * still the tool that was approved: a tool gone, or redefined under the same
 * name by the server running after the restart, is not run, and says why.
 * The turn is then finished as a turn, so the model can still use tools.
 */

const ECHO = fileURLToPath(new URL('./__fixtures__/echo-mcp-server.mjs', import.meta.url));
/* `list_files` is unannotated on the echo server, so it is a write and asks; `delete_everything` is annotated read-only. */
const server = (variant = ''): McpServerSpec => ({ name: 'echo', transport: 'stdio', command: process.execPath, args: [ECHO], env: { ECHO_VARIANT: variant } });
const spec = (servers: McpServerSpec[]): StartSessionSpec => ({ threadId: 'th_1', botId: 'bot_1', systemPrompt: 'You are an agent.', model: 'gpt-5.4', mcpServers: servers, localTools: [] });

const data = (v: unknown): string => `data: ${JSON.stringify(v)}\n\n`;
const USAGE = data({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 }, model: 'gpt-5.4' });
const END = 'data: [DONE]\n\n';
const callStep = (id: string, tool: string, args: unknown): string =>
  data({ choices: [{ delta: { tool_calls: [{ index: 0, id, type: 'function', function: { name: `echo${NS}${tool}`, arguments: JSON.stringify(args) } }] } }] }) +
  data({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
  USAGE +
  END;
const textStep = (text: string): string => data({ choices: [{ delta: { content: text } }] }) + data({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + USAGE + END;

/** Model calls made, by every model below: a test reads it before and after. */
let modelCalls = 0;

/** A model that answers each call with the next step, then with text. */
function model(steps: string[]): typeof fetch {
  let n = 0;
  return (async (url: string | URL | Request) => {
    if (String(url).includes('/models')) return new Response('{"data":[]}', { status: 200 });
    modelCalls += 1;
    const body = steps[n] ?? textStep('Done.');
    n += 1;
    return new Response(new TextEncoder().encode(body), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
}

type Make = (dir: string, steps: string[]) => AgentRuntime;
const ENGINES: Array<[string, Make]> = [
  ['Gateway', (dir, steps) => createLobstackRuntime({ apiKey: 'lsk_live_test', persistDir: dir, fetchImpl: model(steps) })],
  ['BYOK', (dir, steps) => createByokRuntime({ apiKey: 'sk-test', vendor: 'openai', persistDir: dir, fetchImpl: model(steps) })],
];

/**
 * Park a `list_files` call on a card, "crash", resume with `after` as the
 * connector list, answer the re-offered card with `decision`, and return what
 * the resumed session emitted.
 */
async function acrossRestart(
  make: Make,
  opts: { after: McpServerSpec[]; decision: PermissionDecision; afterSteps?: string[] },
): Promise<{ first: PermissionAsk; again: PermissionAsk; events: RuntimeEvent[] }> {
  const dir = mkdtempSync(join(tmpdir(), 'reoffer-connector-'));
  const s1 = await make(dir, [callStep('call_1', 'list_files', { value: 'x' })]).startSession(spec([server()]));
  let s2: Awaited<ReturnType<AgentRuntime['resumeSession']>> | null = null;
  try {
    const first = await new Promise<PermissionAsk>((resolve) => {
      s1.on((e) => e.type === 'permission' && resolve(e.ask));
      void s1.send('go');
    });
    // The process dies here, with the card on screen and nobody's answer.
    s2 = await make(dir, opts.afterSteps ?? []).resumeSession(s1.sessionId, spec(opts.after));
    // One subscriber: a resumed session replays what it emitted before anyone listened to the first one only.
    const events: RuntimeEvent[] = [];
    let onIdle = (): void => undefined;
    const idle = new Promise<void>((resolve) => (onIdle = resolve));
    const again = await new Promise<PermissionAsk>((resolve) => {
      s2!.on((e) => {
        events.push(e);
        if (e.type === 'permission' && e.ask.requestId === first.requestId) resolve(e.ask);
        if (e.type === 'idle') onIdle();
      });
    });
    s2.decide(again.requestId, opts.decision);
    await idle;
    return { first, again, events };
  } finally {
    await s2?.close();
    await s1.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const endOf = (events: RuntimeEvent[], id: string) => events.find((e): e is Extract<RuntimeEvent, { type: 'tool_end' }> => e.type === 'tool_end' && e.toolCallId === id);
const messageOf = (events: RuntimeEvent[]) => events.flatMap((e) => (e.type === 'message' ? [e.text] : [])).at(-1);

describe.each(ENGINES)('%s: a connector call held on a card across a restart', (_name, make) => {
  it('approved: runs on the connector with the approved arguments, and the turn goes on with tools', async () => {
    const { first, again, events } = await acrossRestart(make, {
      after: [server()],
      decision: { decision: 'approve_once' },
      // After the re-offered call: the model reads something more, then answers.
      afterSteps: [callStep('call_2', 'delete_everything', { key: 'k' }), textStep('Both done.')],
    });
    expect(again.requestId).toBe(first.requestId);
    const start = events.find((e) => e.type === 'tool_start');
    expect(start?.type === 'tool_start' && [start.server, start.tool, start.args]).toEqual(['echo', 'list_files', { value: 'x' }]);
    const ran = endOf(events, 'call_1');
    expect(ran?.ok).toBe(true);
    expect(String(ran?.result)).toContain('poked:x');
    // The follow-up is a turn, not one model call: its tool call ran too.
    expect(String(endOf(events, 'call_2')?.result)).toContain('peeked:k');
    expect(messageOf(events)).toBe('Both done.');
  });

  it('denied: not run, and the model is told', async () => {
    const { events } = await acrossRestart(make, { after: [server()], decision: { decision: 'deny' } });
    const end = endOf(events, 'call_1');
    expect(end?.ok).toBe(false);
    expect(end?.notRun).toBe(true);
    expect(messageOf(events)).toBe('Done.');
  });

  it('the connector is gone after the restart: not run, "Tool unavailable."', async () => {
    const { events } = await acrossRestart(make, { after: [], decision: { decision: 'approve_once' } });
    const end = endOf(events, 'call_1');
    expect(end?.ok).toBe(false);
    expect(end?.notRun).toBe(true);
  });

  it.each([
    ['a field added (the old arguments still fit; the fingerprint does not)', 'optional', /changed since it was approved/],
    ['a field retyped (the approved arguments no longer fit)', 'retyped', /no longer takes the approved arguments/],
  ])('the tool redefined across the restart, %s: not run, and says why', async (_what, variant, why) => {
    const { events } = await acrossRestart(make, { after: [server(variant)], decision: { decision: 'approve_once' } });
    const end = endOf(events, 'call_1');
    expect(end?.ok).toBe(false);
    expect(end?.notRun).toBe(true);
    expect(end?.error).toMatch(why);
    expect(String(end?.error)).toMatch(/Ask again if it is still wanted/);
  });
});

/** Several calls in one model step, as a model that issues them together. */
const manyCalls = (calls: Array<[id: string, server: string, tool: string, args: unknown]>): string =>
  data({
    choices: [{ delta: { tool_calls: calls.map(([id, srv, tool, args], index) => ({ index, id, type: 'function', function: { name: `${srv}${NS}${tool}`, arguments: JSON.stringify(args) } })) } }],
  }) +
  data({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
  USAGE +
  END;

/** Park `pending` cards from one first step, "crash", and resume with `after` as the connector list. */
async function resumeHolding(make: Make, first: string, pending: number, after: McpServerSpec[], afterSteps: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'reoffer-many-'));
  const before = [server(), { ...server(), name: 'echo2' }];
  const s1 = await make(dir, [first]).startSession(spec(before));
  const asks: PermissionAsk[] = [];
  await new Promise<void>((resolve) => {
    s1.on((e) => {
      if (e.type === 'permission') asks.push(e.ask);
      if (asks.length === pending) resolve();
    });
    void s1.send('go');
  });
  const s2 = await make(dir, afterSteps).resumeSession(s1.sessionId, spec(after));
  const events: RuntimeEvent[] = [];
  const reoffered: PermissionAsk[] = [];
  let ready = (): void => undefined;
  const allUp = new Promise<void>((resolve) => (ready = resolve));
  s2.on((e) => {
    events.push(e);
    if (e.type === 'permission') reoffered.push(e.ask);
    if (reoffered.length === pending) ready();
  });
  await allUp;
  const cleanup = async (): Promise<void> => {
    await s2.close();
    await s1.close();
    rmSync(dir, { recursive: true, force: true });
  };
  return { s2, asks, reoffered, events, cleanup };
}

const settled = (ms = 300) => new Promise((r) => setTimeout(r, ms));

describe.each(ENGINES)('%s: a resumed turn and the person’s Stop (second review, finding 1)', (_name, make) => {
  it('Stop while a re-offered card is up: no model call after it, no tool runs, one idle', async () => {
    const r = await resumeHolding(make, callStep('call_1', 'list_files', { value: 'x' }), 1, [server()], [
      // What the model would do next if it were asked: a read-only call, which needs no card.
      callStep('call_2', 'delete_everything', { key: 'k' }),
      textStep('Kept going.'),
    ]);
    try {
      const callsAtStop = modelCalls;
      await r.s2.interrupt();
      await settled();
      expect(modelCalls - callsAtStop, 'model calls after Stop').toBe(0);
      expect(r.events.filter((e) => e.type === 'tool_end' && e.ok)).toEqual([]);
      expect(r.events.filter((e) => e.type === 'idle')).toHaveLength(1);
    } finally {
      await r.cleanup();
    }
  });
});

describe.each(ENGINES)('%s: several cards held across a restart (second review, finding 4)', (_name, make) => {
  it('deny one, approve one, and one whose connector is gone: each answered, then the turn finishes once', async () => {
    const first = manyCalls([
      ['call_a', 'echo', 'list_files', { value: 'a' }],
      ['call_b', 'echo', 'list_files', { value: 'b' }],
      ['call_c', 'echo2', 'list_files', { value: 'c' }],
    ]);
    // After the restart only `echo` is there.
    const r = await resumeHolding(make, first, 3, [server()], [textStep('All three answered.')]);
    try {
      const callsBefore = modelCalls;
      const byValue = (v: string) => r.reoffered.find((a) => (a.args as { value?: string } | null)?.value === v)!;
      const idle = new Promise<void>((resolve) => r.s2.on((e) => e.type === 'idle' && resolve()));
      r.s2.decide(byValue('a').requestId, { decision: 'deny' });
      r.s2.decide(byValue('b').requestId, { decision: 'approve_once' });
      r.s2.decide(byValue('c').requestId, { decision: 'approve_once' });
      await idle;
      await settled();
      const end = (id: string) => r.events.find((e): e is Extract<RuntimeEvent, { type: 'tool_end' }> => e.type === 'tool_end' && e.toolCallId === id);
      expect([end('call_a')?.ok, end('call_a')?.notRun]).toEqual([false, true]);
      expect(String(end('call_b')?.result)).toContain('poked:b');
      expect([end('call_c')?.ok, end('call_c')?.notRun]).toEqual([false, true]);
      expect(modelCalls - callsBefore, 'one model call to finish the turn').toBe(1);
      expect(r.events.filter((e) => e.type === 'idle')).toHaveLength(1);
      expect(messageOf(r.events)).toBe('All three answered.');
    } finally {
      await r.cleanup();
    }
  });
});

describe('an approval kept from before fingerprints (second review, finding 2)', () => {
  const remote = { server: 'echo', tool: 'list_files', parameters: { type: 'object', properties: { value: { type: 'string' } } } };
  it('is refused, and says why in its own words', () => {
    const out = recheckReoffered({ args: { value: 'x' }, fingerprint: null }, { name: `echo${NS}list_files`, remote });
    expect(out).toEqual({
      ok: false,
      message: 'Not run: this was approved before the app could check that list_files on echo has not changed since. Ask again if it is still wanted.',
    });
  });

  it('a matching fingerprint still runs (the control)', () => {
    const args = { value: 'x' };
    expect(recheckReoffered({ args, fingerprint: callFingerprint(args, remote.parameters) }, { name: `echo${NS}list_files`, remote })).toEqual({ ok: true, args });
  });
});
