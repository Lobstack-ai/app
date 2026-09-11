/**
 * The gateway adapter, against a real HTTP server.
 *
 * Not a mocked `fetch`. Every failure this file exists to catch lives in the
 * bytes: a frame cut in half by the network, a receipt in the frame after the
 * one that looked terminal, a redirect that quietly removes the Authorization
 * header. A test that stubs `fetch` proves the adapter agrees with itself.
 *
 * The last test is the P0 case and the reason this engine costs what it costs:
 * the Gateway is stateless, so a thread interrupted by an approval can only
 * finish after a restart if the adapter kept the conversation and replayed it.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { describeSaving } from '@harness/core';
import type { LocalToolSpec, RuntimeEvent, StartSessionSpec, UsageDelta } from '@harness/core';

import { createGatewayRuntime, resolveGatewayBase } from './gateway.js';
// @ts-expect-error -- a .mjs fixture, deliberately plain JS so it can also be run by hand
import { startFakeGateway } from '../test/fake-gateway.mjs';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const KEY = 'lsk_test_' + 'a'.repeat(56);

interface Fake {
  baseUrl: string;
  requests: Array<{ body: Record<string, unknown>; client: string | null }>;
  close: () => Promise<void>;
}

function spec(overrides: Partial<StartSessionSpec> = {}): StartSessionSpec {
  return {
    threadId: 'th_test',
    botId: 'bot_test',
    systemPrompt: 'You are a test bot.',
    model: 'claude-opus-5',
    mcpServers: [],
    localTools: [],
    ...overrides,
  };
}

function collect(session: { on(h: (e: RuntimeEvent) => void): () => void }): RuntimeEvent[] {
  const events: RuntimeEvent[] = [];
  session.on((e) => events.push(e));
  return events;
}

function usageOf(events: RuntimeEvent[]): UsageDelta {
  const usage = events.find((e): e is Extract<RuntimeEvent, { type: 'usage' }> => e.type === 'usage');
  if (!usage) throw new Error(`no usage event; got ${events.map((e) => e.type).join(', ')}`);
  return usage.usage;
}

/** A tool that needs approval, and records whether it actually ran. */
function gatedTool(): { spec: LocalToolSpec; calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    spec: {
      name: 'send_message',
      description: 'Send a message on your behalf',
      parameters: { type: 'object', properties: { to: { type: 'string' } } },
      readOnly: false,
      handler: async (args) => {
        calls.push(args);
        return { sent: true };
      },
    },
  };
}

function waitFor(check: () => boolean, what: string, ms = 4000): Promise<void> {
  const deadline = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const tick = (): void => {
      if (check()) return resolve();
      if (Date.now() > deadline) return reject(new Error(`timed out waiting for ${what}`));
      setTimeout(tick, 5);
    };
    tick();
  });
}

/* ------------------------------------------------------------------ */

describe('the gateway base URL', () => {
  it('defaults to www, because the apex redirects and a redirect drops the key', () => {
    expect(resolveGatewayBase(undefined).baseUrl).toBe('https://www.lobstack.ai/api/gateway/v1');
  });

  it('rewrites the apex, and says it did', () => {
    const { baseUrl, corrected } = resolveGatewayBase('https://lobstack.ai/api/gateway/v1');
    expect(baseUrl).toBe('https://www.lobstack.ai/api/gateway/v1');
    expect(corrected).toBe(true);
  });

  it('leaves any other host alone, trailing slash aside', () => {
    const { baseUrl, corrected } = resolveGatewayBase('http://127.0.0.1:9/api/gateway/v1/');
    expect(baseUrl).toBe('http://127.0.0.1:9/api/gateway/v1');
    expect(corrected).toBe(false);
  });
});

describe('the gateway adapter', () => {
  let fake: Fake;
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gw-test-'));
  });

  afterEach(async () => {
    await fake?.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function runtimeFor(opts: Parameters<typeof startFakeGateway>[0] = {}) {
    fake = (await startFakeGateway(opts)) as Fake;
    const runtime = createGatewayRuntime({
      gatewayBaseUrl: fake.baseUrl,
      apiKey: KEY,
      persistDir: dir,
    });
    await runtime.start();
    return runtime;
  }

  it('parses the receipt off the frame that arrives after finish_reason: stop', async () => {
    const runtime = await runtimeFor();
    const session = await runtime.startSession(spec());
    const events = collect(session);
    await session.send('hello');

    const usage = usageOf(events);
    // The receipt, in full. Every one of these fields lives in the frame the
    // gateway sends *after* the stop frame; a reader that ended the stream on
    // `finish_reason` would have all of them null.
    expect(usage.requestId).toBe('req_test');
    expect(usage.servedModel).toBe('claude-haiku-4-5');
    expect(usage.requestedModel).toBe('claude-opus-5');
    expect(usage.costUsd).toBeCloseTo(0.0011, 6);
    expect(usage.savingsUsd).toBeCloseTo(0.0044, 6);
    expect(usage.priced).toBe(true);
    expect(usage.basis).toBe('receipt');
    expect(usage.baselineReason).toBe('named');
    // `prompt_tokens` includes the cached reads, so the fresh count is the
    // difference rather than the whole prompt.
    expect(usage.tokensIn).toBe(280);
    expect(usage.tokensCached).toBe(120);
    expect(usage.tokensOut).toBe(140);

    // And the text survived being cut in half mid-frame.
    const message = events.find((e) => e.type === 'message');
    expect(message).toMatchObject({ type: 'message', text: 'Hello there' });
    expect(events.at(-1)).toEqual({ type: 'idle' });

    await session.close();
    await runtime.stop();
  });

  it('asks for the usage frame, and says who it is', async () => {
    const runtime = await runtimeFor();
    const session = await runtime.startSession(spec());
    await session.send('hello');

    const first = fake.requests[0];
    expect(first?.client).toBe('lob-bot');
    expect(first?.body['stream']).toBe(true);
    // Without this the frame carrying the receipt never arrives at all.
    expect(first?.body['stream_options']).toEqual({ include_usage: true });

    await session.close();
    await runtime.stop();
  });

  it('keeps an unpriced call null rather than calling it free', async () => {
    const runtime = await runtimeFor({ unpriced: true });
    const session = await runtime.startSession(spec());
    const events = collect(session);
    await session.send('hello');

    const usage = usageOf(events);
    // The whole point of the nullable field. A 0 here would put "$0.00" next to
    // a call that is on the bill.
    expect(usage.costUsd).toBeNull();
    expect(usage.priced).toBe(false);
    // Tokens were still counted; only the price is unknown.
    expect(usage.tokensOut).toBe(140);

    await session.close();
    await runtime.stop();
  });

  it('reports no receipt at all as unpriced, not as zero', async () => {
    const runtime = await runtimeFor({ noReceipt: true });
    const session = await runtime.startSession(spec());
    const events = collect(session);
    await session.send('hello');

    const usage = usageOf(events);
    expect(usage.costUsd).toBeNull();
    expect(usage.priced).toBe(false);
    // The model still came off the frames, so the step is filed correctly.
    expect(usage.servedModel).toBe('claude-haiku-4-5');

    await session.close();
    await runtime.stop();
  });

  it('labels a plan-ceiling saving as a comparison, never as a saving', async () => {
    const runtime = await runtimeFor({ ceilingBaseline: true });
    const session = await runtime.startSession(spec());
    const events = collect(session);
    await session.send('hello');

    const usage = usageOf(events);
    expect(usage.baselineReason).toBe('plan_ceiling');
    expect(usage.baselineModel).toBe('claude-fable-5-1');
    expect(usage.requestedModel).toBe('auto');

    // The rule, pinned. This is the same standard the lobstack CLI holds: a
    // number measured against a model nobody asked for may not wear the word
    // "saved", and the model it was measured against has to be nameable.
    const described = describeSaving(usage);
    expect(described?.label).toBe('vs ceiling');
    expect(described?.note).toContain('claude-fable-5-1');

    await session.close();
    await runtime.stop();
  });

  it('fails loudly on a redirect instead of losing the key to it', async () => {
    const runtime = await runtimeFor({ redirect: 307 });
    const session = await runtime.startSession(spec());
    const events = collect(session);
    await session.send('hello');

    const error = events.find((e): e is Extract<RuntimeEvent, { type: 'error' }> => e.type === 'error');
    expect(error?.message).toContain('redirected');
    // The explanation, not just the symptom: "missing credentials" on a valid
    // key is what this looks like from the outside.
    expect(error?.message).toContain('Authorization');

    await session.close();
    await runtime.stop();
  });

  it('reads the catalogue, including a model with no price', async () => {
    const runtime = await runtimeFor();
    const models = await runtime.models();
    expect(models.map((m) => m.id)).toContain('claude-fable-5-1');
    const unpriced = models.find((m) => m.id === 'llama-4-scout-local');
    expect(unpriced?.inputUsdPerMTok).toBe(0);
    expect(models.find((m) => m.id === 'claude-haiku-4-5')?.tier).toBe('light');
    await runtime.stop();
  });

  it('refuses to send anything without a key, and says so through auth()', async () => {
    fake = (await startFakeGateway()) as Fake;
    const runtime = createGatewayRuntime({ gatewayBaseUrl: fake.baseUrl, persistDir: dir });
    await runtime.start();
    const status = await runtime.auth();
    expect(status.authenticated).toBe(false);
    expect(status.detail).toContain('API key');
    expect(fake.requests).toHaveLength(0);
    await runtime.stop();
  });

  it('substitutes auto for a model this gateway does not serve', async () => {
    const runtime = await runtimeFor();
    // A model id from another engine's catalogue. Sending it would be a 400 in
    // the middle of somebody's sentence; delegating is at worst a worse price,
    // and the receipt says the choice was delegated.
    const session = await runtime.startSession(spec({ model: 'gpt-5.6-luna' }));
    await session.send('hello');
    expect(fake.requests[0]?.body['model']).toBe('auto');
    await session.close();
    await runtime.stop();
  });

  /* ---------------- tool calls and the approval gate ---------------- */

  it('turns a tool_call into the same approval gate every other engine uses', async () => {
    const tool = gatedTool();
    const runtime = await runtimeFor({ toolName: 'send_message', toolArgs: '{"to":"finance@example.com"}' });
    const session = await runtime.startSession(spec({ localTools: [tool.spec] }));
    const events = collect(session);

    const turn = session.send('email finance');
    await waitFor(() => events.some((e) => e.type === 'permission'), 'the permission ask');

    // tool_start first, then the ask: the trace shows the call before the card.
    expect(events.map((e) => e.type).slice(0, 3)).toEqual(['usage', 'tool_start', 'permission']);
    const start = events.find((e): e is Extract<RuntimeEvent, { type: 'tool_start' }> => e.type === 'tool_start');
    // Arguments arrived in two pieces and were concatenated before parsing.
    expect(start?.args).toEqual({ to: 'finance@example.com' });
    expect(start?.server).toBe('harness');

    const ask = events.find((e): e is Extract<RuntimeEvent, { type: 'permission' }> => e.type === 'permission')!.ask;
    expect(ask.kind).toBe('custom_tool');
    // `target` is the specific tool, because "allow for this session" is keyed
    // on it -- a coarser value would widen every rule minted from it.
    expect(ask.target).toBe('send_message');
    expect(ask.readOnly).toBe(false);

    // Nothing ran while the ask was outstanding. That is the product.
    expect(tool.calls).toHaveLength(0);

    session.decide(ask.requestId, { decision: 'approve_once' });
    await turn;

    expect(tool.calls).toEqual([{ to: 'finance@example.com' }]);
    const end = events.find((e): e is Extract<RuntimeEvent, { type: 'tool_end' }> => e.type === 'tool_end');
    expect(end?.ok).toBe(true);
    expect(events.at(-1)).toEqual({ type: 'idle' });

    // The tool result was fed back as a `tool` message against the call id, or
    // every later request would 400.
    const second = fake.requests[1]?.body['messages'] as Array<Record<string, unknown>>;
    expect(second.some((m) => m['role'] === 'tool' && m['tool_call_id'] === 'call_1')).toBe(true);

    await session.close();
    await runtime.stop();
  });

  it('does not run a denied tool, and tells the model why', async () => {
    const tool = gatedTool();
    const runtime = await runtimeFor({ toolName: 'send_message', toolArgs: '{"to":"finance@example.com"}' });
    const session = await runtime.startSession(spec({ localTools: [tool.spec] }));
    const events = collect(session);

    const turn = session.send('email finance');
    await waitFor(() => events.some((e) => e.type === 'permission'), 'the permission ask');
    const ask = events.find((e): e is Extract<RuntimeEvent, { type: 'permission' }> => e.type === 'permission')!.ask;
    session.decide(ask.requestId, { decision: 'deny', feedback: 'Not to that address.' });
    await turn;

    expect(tool.calls).toHaveLength(0);
    const end = events.find((e): e is Extract<RuntimeEvent, { type: 'tool_end' }> => e.type === 'tool_end');
    expect(end?.ok).toBe(false);
    expect(end?.error).toContain('Not to that address.');

    await session.close();
    await runtime.stop();
  });

  it('says plainly that MCP connectors are unreachable rather than offering them', async () => {
    const runtime = await runtimeFor();
    const session = await runtime.startSession(
      spec({ mcpServers: [{ name: 'filesystem', transport: 'stdio', command: 'x' }] }),
    );
    const events = collect(session);
    const error = events.find((e): e is Extract<RuntimeEvent, { type: 'error' }> => e.type === 'error');
    expect(error?.message).toContain('filesystem');
    expect(error?.message).toContain('cannot run MCP servers');
    await session.close();
    await runtime.stop();
  });

  /* ---------------- the P0 case ---------------- */

  it('resumes an approval across a restart, with the history intact', async () => {
    const tool = gatedTool();
    fake = (await startFakeGateway({
      toolName: 'send_message',
      toolArgs: '{"to":"finance@example.com"}',
    })) as Fake;

    const make = () => {
      const rt = createGatewayRuntime({
        gatewayBaseUrl: fake.baseUrl,
        apiKey: KEY,
        persistDir: dir,
      });
      return rt;
    };

    /* --- the process that dies ------------------------------------- */

    const first = make();
    await first.start();
    const before = await first.startSession(spec({ localTools: [tool.spec] }));
    const sessionId = before.sessionId;
    const beforeEvents = collect(before);

    void before.send('email finance');
    await waitFor(() => beforeEvents.some((e) => e.type === 'permission'), 'the first ask');
    const asked = beforeEvents.find(
      (e): e is Extract<RuntimeEvent, { type: 'permission' }> => e.type === 'permission',
    )!.ask;

    /*
     * The ask is already on disk, before anybody decided anything.
     *
     * Read straight off the file rather than through the adapter, because the
     * claim being tested is about the write and not about the API: the P0 spike
     * SIGKILLs the process the instant it sees the `permission` event, so an ask
     * merely queued for writing would be gone.
     */
    const onDisk = JSON.parse(
      await readFile(join(dir, `${sessionId}.json`), 'utf8'),
    ) as { pending: Array<{ ask: { requestId: string } }>; history: Array<{ role: string }> };
    expect(onDisk.pending.map((p) => p.ask.requestId)).toEqual([asked.requestId]);
    expect(onDisk.history.some((m) => m.role === 'user')).toBe(true);

    /*
     * And now the process is gone.
     *
     * No `close()` and no `stop()`, deliberately. A graceful shutdown is
     * *supposed* to answer every outstanding ask with "no user available" --
     * nothing may be left holding a promise that never settles -- so calling it
     * here would test the orderly path and prove nothing about a crash. This is
     * the crash: the objects are abandoned where they stand and the next process
     * has only the file above to work from.
     */
    expect(tool.calls).toHaveLength(0);

    /* --- a new process, same directory ----------------------------- */

    const secondTool = gatedTool();
    const second = make();
    await second.start();
    const after = await second.resumeSession(sessionId, spec({ localTools: [secondTool.spec] }));
    expect(after.sessionId).toBe(sessionId);
    const afterEvents = collect(after);

    await waitFor(() => afterEvents.some((e) => e.type === 'permission'), 'the re-offered ask');
    const reoffered = afterEvents.find(
      (e): e is Extract<RuntimeEvent, { type: 'permission' }> => e.type === 'permission',
    )!.ask;

    // The same request id, so the approval row already in the database resolves
    // the call it was created for rather than a new one nobody has seen.
    expect(reoffered.requestId).toBe(asked.requestId);
    expect(reoffered.target).toBe('send_message');
    // The tool_start was replayed too, with the original call id: the new
    // process never saw the first one, and the UI has to be able to draw it.
    const replay = afterEvents.find(
      (e): e is Extract<RuntimeEvent, { type: 'tool_start' }> => e.type === 'tool_start',
    );
    expect(replay?.toolCallId).toBe('call_1');

    const requestsBefore = fake.requests.length;
    after.decide(reoffered.requestId, { decision: 'approve_once' });

    await waitFor(() => afterEvents.some((e) => e.type === 'idle'), 'the resumed turn to finish');

    // It actually ran, in the new process.
    expect(secondTool.calls).toEqual([{ to: 'finance@example.com' }]);

    /* --- the history, which is the whole cost of this engine -------- */

    const resumed = fake.requests[requestsBefore]?.body['messages'] as Array<Record<string, unknown>>;
    expect(resumed).toBeTruthy();
    // The system prompt is composed fresh from the spec, not stored, so an
    // edited bot profile takes effect on the next turn.
    expect(resumed[0]).toMatchObject({ role: 'system' });
    // The user's original message, from before the restart.
    expect(resumed.some((m) => m['role'] === 'user' && m['content'] === 'email finance')).toBe(true);
    // The assistant turn that asked for the tool, with its call.
    expect(resumed.some((m) => m['role'] === 'assistant' && Array.isArray(m['tool_calls']))).toBe(true);
    // And the result, answering that call id. A tool result with no matching
    // call is a 400, and a 400 on replay is a thread that can never take
    // another turn.
    expect(
      resumed.some((m) => m['role'] === 'tool' && m['tool_call_id'] === 'call_1'),
    ).toBe(true);

    await after.close();
    await second.stop();
  });

  it('starts a fresh session rather than erroring on a session id it has never seen', async () => {
    const runtime = await runtimeFor();
    // A thread row can point at a session another engine minted. That must not
    // be a thread which can never take another turn.
    const session = await runtime.resumeSession('copilot_session_from_elsewhere', spec());
    expect(session.sessionId).toBe('copilot_session_from_elsewhere');
    const events = collect(session);
    await session.send('hello');
    expect(events.some((e) => e.type === 'message')).toBe(true);
    await session.close();
    await runtime.stop();
  });
});
