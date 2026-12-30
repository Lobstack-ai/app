import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AgentRuntime, LocalToolSpec, RuntimeEvent, StartSessionSpec } from '@harness/core';

import { createMockRuntime } from './mock.js';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function spec(overrides: Partial<StartSessionSpec> = {}): StartSessionSpec {
  return {
    threadId: 'th_test',
    botId: 'bot_test',
    systemPrompt: 'You are a test bot.',
    model: 'claude-sonnet-5',
    mcpServers: [],
    localTools: [],
    ...overrides,
  };
}

/** Let every queued microtask and timer-free continuation run. */
function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function types(events: RuntimeEvent[]): string[] {
  return events.map((e) => e.type);
}

function collect(session: { on(h: (e: RuntimeEvent) => void): () => void }): RuntimeEvent[] {
  const events: RuntimeEvent[] = [];
  session.on((e) => events.push(e));
  return events;
}

/* ------------------------------------------------------------------ */

describe('mock runtime', () => {
  let runtime: AgentRuntime;

  beforeAll(async () => {
    runtime = createMockRuntime({ speed: 0 });
    await runtime.start();
  });

  afterAll(async () => {
    await runtime.stop();
  });

  it('reports itself as authenticated with no credentials', async () => {
    expect(runtime.engine).toBe('mock');
    await expect(runtime.auth()).resolves.toEqual({
      authenticated: true,
      method: 'byok',
      detail: 'Mock engine — no credentials required',
    });
  });

  it('returns the model catalogue with prices', async () => {
    const models = await runtime.models();
    expect(models.length).toBeGreaterThan(0);
    const sonnet = models.find((m) => m.id === 'claude-sonnet-5');
    expect(sonnet?.outputUsdPerMTok).toBe(10);
  });

  it('streams text, then usage, then the message, then idle', async () => {
    const session = await runtime.startSession(spec());
    const events = collect(session);

    await session.send('Say hello to the team.');

    const seen = types(events);
    expect(seen[0]).toBe('text_delta');
    expect(seen.filter((t) => t === 'text_delta').length).toBeGreaterThan(1);

    // The tail is exact and ordered: usage, message, idle.
    expect(seen.slice(-3)).toEqual(['usage', 'message', 'idle']);
    expect(seen).not.toContain('permission');
    expect(seen).not.toContain('tool_start');

    const usage = events.find((e) => e.type === 'usage');
    if (usage?.type !== 'usage') throw new Error('no usage event');
    expect(usage.usage.model).toBe('claude-sonnet-5');
    expect(usage.usage.tokensIn).toBeGreaterThan(0);
    expect(usage.usage.tokensOut).toBeGreaterThan(0);
    expect(usage.usage.costUsd).toBeGreaterThan(0);

    const message = events.find((e) => e.type === 'message');
    if (message?.type !== 'message') throw new Error('no message event');
    const streamed = events
      .filter((e): e is Extract<RuntimeEvent, { type: 'text_delta' }> => e.type === 'text_delta')
      .map((e) => e.text)
      .join('');
    expect(streamed).toBe(message.text);

    await session.close();
  });

  it('blocks on a permission ask for a write and only then reaches idle', async () => {
    const session = await runtime.startSession(spec());
    const events = collect(session);

    const turn = session.send('Please write the summary to the notes file.');
    await settle();

    // The tool starts first, then the ask; the turn is suspended there.
    expect(types(events)).toEqual(['tool_start', 'permission']);

    const ask = events.find((e) => e.type === 'permission');
    if (ask?.type !== 'permission') throw new Error('no permission event');
    expect(ask.ask.kind).toBe('write');
    expect(ask.ask.readOnly).toBe(false);
    expect(ask.ask.canRememberForSession).toBe(true);
    expect(ask.ask.requestId).toBeTruthy();

    await settle();
    expect(types(events)).not.toContain('idle');

    session.decide(ask.ask.requestId, { decision: 'approve_once' });
    await turn;

    const seen = types(events);
    expect(seen).toContain('tool_end');
    expect(seen.slice(-3)).toEqual(['usage', 'message', 'idle']);

    const end = events.find((e) => e.type === 'tool_end');
    if (end?.type !== 'tool_end') throw new Error('no tool_end event');
    expect(end.ok).toBe(true);

    await session.close();
  });

  it('asks as an MCP call for "send" and as a write for "delete"', async () => {
    for (const [prompt, kind] of [
      ['Send this to the customer.', 'mcp'],
      ['Delete the draft.', 'write'],
    ] as const) {
      const session = await runtime.startSession(spec());
      const events = collect(session);
      const turn = session.send(prompt);
      await settle();
      const ask = events.find((e) => e.type === 'permission');
      if (ask?.type !== 'permission') throw new Error(`no permission event for "${prompt}"`);
      expect(ask.ask.kind).toBe(kind);
      expect(ask.ask.readOnly).toBe(false);
      expect(ask.ask.server).toBe(kind === 'mcp' ? 'mock-mail' : null);
      session.decide(ask.ask.requestId, { decision: 'approve_once' });
      await turn;
      await session.close();
    }
  });

  it('denies cleanly: tool_end ok false, and the turn still reaches idle', async () => {
    const session = await runtime.startSession(spec());
    const events = collect(session);

    const turn = session.send('Delete the old report.');
    await settle();

    const ask = events.find((e) => e.type === 'permission');
    if (ask?.type !== 'permission') throw new Error('no permission event');
    session.decide(ask.ask.requestId, { decision: 'deny', feedback: 'Not that one' });
    await turn;

    const end = events.find((e) => e.type === 'tool_end');
    if (end?.type !== 'tool_end') throw new Error('no tool_end event');
    expect(end.ok).toBe(false);
    expect(end.error).toContain('Not that one');

    expect(types(events)).toContain('idle');

    const message = events.find((e) => e.type === 'message');
    if (message?.type !== 'message') throw new Error('no message event');
    expect(message.text.toLowerCase()).toContain('did not run');

    await session.close();
  });

  it('remembers an approve-for-session decision and stops asking', async () => {
    const session = await runtime.startSession(spec());
    const first = collect(session);
    const turn = session.send('Write the notes.');
    await settle();
    const ask = first.find((e) => e.type === 'permission');
    if (ask?.type !== 'permission') throw new Error('no permission event');
    session.decide(ask.ask.requestId, { decision: 'approve_for_session' });
    await turn;

    const second: RuntimeEvent[] = [];
    session.on((e) => second.push(e));
    await session.send('Write the notes again.');
    expect(types(second)).not.toContain('permission');
    expect(types(second)).toContain('tool_end');

    await session.close();
  });

  it('runs a read-only tool with no permission ask', async () => {
    const session = await runtime.startSession(spec());
    const events = collect(session);
    await session.send('Search the workspace for the meeting notes.');

    const seen = types(events);
    expect(seen).not.toContain('permission');
    expect(seen.slice(0, 2)).toEqual(['tool_start', 'tool_end']);

    const start = events.find((e) => e.type === 'tool_start');
    if (start?.type !== 'tool_start') throw new Error('no tool_start event');
    expect(start.tool).toBe('grep');

    await session.close();
  });

  it('emits an error event when the prompt asks for a failure', async () => {
    const session = await runtime.startSession(spec());
    const events = collect(session);
    await session.send('Make this fail.');
    expect(types(events)).toEqual(['error']);
    await session.close();
  });

  it('invokes a local tool named in the prompt as use:<toolname>', async () => {
    const calls: unknown[] = [];
    const tool: LocalToolSpec = {
      name: 'save_routine',
      description: 'Save a routine.',
      parameters: { type: 'object', properties: { title: { type: 'string' } } },
      readOnly: false,
      handler: async (args) => {
        calls.push(args);
        return { saved: true, id: 'rtn_1' };
      },
    };

    const session = await runtime.startSession(spec({ localTools: [tool] }));
    const events = collect(session);
    await session.send('Great work — now use:save_routine {"title":"Weekly digest"} for me.');

    expect(calls).toEqual([{ title: 'Weekly digest' }]);

    const start = events.find((e) => e.type === 'tool_start');
    if (start?.type !== 'tool_start') throw new Error('no tool_start event');
    expect(start.tool).toBe('save_routine');
    expect(start.server).toBe('harness');

    const end = events.find((e) => e.type === 'tool_end');
    if (end?.type !== 'tool_end') throw new Error('no tool_end event');
    expect(end.ok).toBe(true);
    expect(end.result).toEqual({ saved: true, id: 'rtn_1' });
    expect(end.toolCallId).toBe(start.toolCallId);

    expect(types(events)).toContain('idle');
    await session.close();
  });

  it('ignores use:<name> for a tool that was not registered', async () => {
    const session = await runtime.startSession(spec());
    const events = collect(session);
    await session.send('Try use:not_a_tool please.');
    expect(types(events)).not.toContain('tool_start');
    await session.close();
  });
});

describe('mock runtime persistence', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'harness-mock-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('resumes a session by id after the runtime is stopped and recreated', async () => {
    const before = createMockRuntime({ speed: 0, persistDir: dir });
    await before.start();
    const session = await before.startSession(spec());
    const sessionId = session.sessionId;
    await session.send('First turn.');
    await session.close();
    await before.stop();

    // A new runtime object with no shared memory: the process restarted.
    const after = createMockRuntime({ speed: 0, persistDir: dir });
    await after.start();
    const resumed = await after.resumeSession(sessionId, spec());
    expect(resumed.sessionId).toBe(sessionId);

    const events = collect(resumed);
    await resumed.send('Second turn.');

    expect(types(events).slice(-3)).toEqual(['usage', 'message', 'idle']);
    const message = events.find((e) => e.type === 'message');
    if (message?.type !== 'message') throw new Error('no message event');
    // Turn 2, not turn 1 -- the history came back off disk.
    expect(message.text).toContain('turn 2');

    await resumed.close();
    await after.stop();
  });

  // These two run in order: the first leaves an undecided ask on disk, the
  // second proves that deciding it on the resumed session cleared it.
  let crashedSessionId = '';

  it('re-offers a permission ask that was pending when the process died', async () => {
    const crashed = createMockRuntime({ speed: 0, persistDir: dir });
    await crashed.start();
    const session = await crashed.startSession(spec());
    const events = collect(session);

    // Deliberately not awaited: this turn never finishes.
    void session.send('Write the summary to notes.md.');
    await settle();

    const ask = events.find((e) => e.type === 'permission');
    if (ask?.type !== 'permission') throw new Error('no permission event');
    crashedSessionId = session.sessionId;
    const requestId = ask.ask.requestId;

    // The crash: no decide(), no session.close(). Drop the runtime and forget it.
    await crashed.stop();

    const after = createMockRuntime({ speed: 0, persistDir: dir });
    await after.start();
    const resumed = await after.resumeSession(crashedSessionId, spec());

    const seen: RuntimeEvent[] = [];
    let reachedIdle = (): void => {};
    const idle = new Promise<void>((resolve) => {
      reachedIdle = resolve;
    });
    resumed.on((event) => {
      seen.push(event);
      if (event.type === 'idle') reachedIdle();
    });

    // The ask is re-offered without anyone having to send anything first.
    const reoffered = seen.find((e) => e.type === 'permission');
    if (reoffered?.type !== 'permission') throw new Error('the pending ask was not re-offered');
    expect(reoffered.ask.requestId).toBe(requestId);
    expect(reoffered.ask.kind).toBe('write');
    expect(reoffered.ask.target).toBe(ask.ask.target);

    // The suspended call is replayed with its original id, before the ask.
    const start = seen.find((e) => e.type === 'tool_start');
    if (start?.type !== 'tool_start') throw new Error('no tool_start on resume');
    expect(types(seen).slice(0, 2)).toEqual(['tool_start', 'permission']);

    resumed.decide(reoffered.ask.requestId, { decision: 'approve_once' });
    await idle;

    const end = seen.find((e) => e.type === 'tool_end');
    if (end?.type !== 'tool_end') throw new Error('no tool_end after approving');
    expect(end.ok).toBe(true);
    expect(end.toolCallId).toBe(start.toolCallId);
    expect(types(seen).slice(-3)).toEqual(['usage', 'message', 'idle']);

    await resumed.close();
    await after.stop();
  });

  it('clears the pending ask once it is decided, so a later resume is clean', async () => {
    expect(crashedSessionId).not.toBe('');
    const runtime = createMockRuntime({ speed: 0, persistDir: dir });
    await runtime.start();
    const resumed = await runtime.resumeSession(crashedSessionId, spec());
    const events = collect(resumed);

    await settle();
    expect(types(events)).not.toContain('permission');

    await resumed.send('Anything new?');
    expect(types(events)).not.toContain('permission');
    expect(types(events).slice(-3)).toEqual(['usage', 'message', 'idle']);

    await resumed.close();
    await runtime.stop();
  });

  it('resumes an unknown session id as a fresh session rather than failing', async () => {
    const runtime = createMockRuntime({ speed: 0, persistDir: dir });
    const resumed = await runtime.resumeSession('mock_never_seen', spec());
    expect(resumed.sessionId).toBe('mock_never_seen');
    const events = collect(resumed);
    await resumed.send('Hello.');
    expect(types(events)).toContain('idle');
    await resumed.close();
    await runtime.stop();
  });
});
