import { describe, expect, it } from 'vitest';

import type { RuntimeEvent, StartSessionSpec, UsageDelta } from '@harness/core';

import { createRuntime, describeEngine } from './index.js';
import { createLocalRuntime, loopbackOrigin } from './local.js';

/**
 * The local engine: a model on this computer, through the BYOK wire.
 *
 * What it must never get wrong is the three places it differs from BYOK: it
 * asks for no key (and sends none), it never stands a sign-in in front of the
 * workspace, and its cost is a true $0 labelled `local` -- not `unpriced`,
 * which the UI reads as a missing figure. And an agent with a cloud model id
 * still answers, on the model that is installed.
 *
 * A fake `fetch` stands in for llama-server; nothing here touches the network.
 */

function openAiStream(frames: unknown[]): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(
    [...frames.map((f) => `data: ${JSON.stringify(f)}\n\n`), 'data: [DONE]\n\n'].join(''),
  );
  return new ReadableStream({
    start(c) {
      c.enqueue(bytes);
      c.close();
    },
  });
}

const SPEC = (model = 'claude-sonnet-5'): StartSessionSpec => ({
  threadId: 'th_1',
  botId: 'bot_1',
  systemPrompt: 'You are a bot.',
  model,
  mcpServers: [],
  localTools: [],
});

function usageOf(events: RuntimeEvent[]): UsageDelta {
  const usage = events.find((e) => e.type === 'usage');
  if (usage?.type !== 'usage') throw new Error('the turn emitted no usage event');
  return usage.usage;
}

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}

/** A fake llama-server: `/health`, `/v1/models` and a streamed completion. */
function fakeServer(opts: { health?: number | 'down'; models?: string[]; noHealth?: boolean } = {}) {
  const calls: Call[] = [];
  const served = opts.models ?? ['qwen3.8-27b-q4_k_m'];
  const fetchImpl = (async (u: string | URL | Request, init?: RequestInit) => {
    const url = String(u);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      url,
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null,
    });
    if (opts.health === 'down') throw new TypeError('fetch failed: connect ECONNREFUSED 127.0.0.1:8080');
    if (url.endsWith('/health')) {
      if (opts.noHealth) return new Response('not found', { status: 404 });
      return new Response(JSON.stringify({ status: 'ok' }), { status: opts.health ?? 200 });
    }
    if (url.endsWith('/v1/models')) {
      return new Response(JSON.stringify({ object: 'list', data: served.map((id) => ({ id, object: 'model' })) }), { status: 200 });
    }
    if (url.endsWith('/v1/chat/completions')) {
      const body = JSON.parse(String(init?.body)) as { model: string };
      return new Response(
        openAiStream([
          { choices: [{ delta: { content: 'Hello from this computer.' } }], model: body.model },
          { choices: [{ delta: {}, finish_reason: 'stop' }], model: body.model },
          { choices: [], usage: { prompt_tokens: 40, completion_tokens: 6 }, model: body.model },
        ]),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );
    }
    return new Response('no such route', { status: 404 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe('the local engine: no key, no sign-in', () => {
  it('is signed in with no key while the server is healthy, and says so', async () => {
    const { calls, fetchImpl } = fakeServer();
    const rt = createLocalRuntime({ localBaseUrl: 'http://127.0.0.1:41234', fetchImpl });
    const auth = await rt.auth();
    expect(rt.engine).toBe('local');
    expect(auth.authenticated).toBe(true);
    expect(auth.method).toBe('local');
    expect(auth.detail).toContain('qwen3.8-27b-q4_k_m');
    expect(calls[0]?.url).toBe('http://127.0.0.1:41234/health');
    // Nothing was sent that looks like a credential.
    for (const c of calls) expect(c.headers.Authorization).toBeUndefined();
  });

  it('never shows a sign-in gate while the server is down or loading, offline included', async () => {
    const down = createLocalRuntime({ localBaseUrl: 'http://127.0.0.1:41234', fetchImpl: fakeServer({ health: 'down' }).fetchImpl });
    const offline = await down.auth();
    expect(offline.authenticated).toBe(true);
    expect(offline.method).toBe('local');
    expect(offline.detail).toMatch(/isn’t running/);

    const loading = createLocalRuntime({ localBaseUrl: 'http://127.0.0.1:41234', fetchImpl: fakeServer({ health: 503 }).fetchImpl });
    const l = await loading.auth();
    expect(l.authenticated).toBe(true);
    expect(l.detail).toMatch(/still loading/);
  });

  it('checks an Ollama, which has no /health, by its model list', async () => {
    const { calls, fetchImpl } = fakeServer({ noHealth: true, models: ['qwen3:8b'] });
    const rt = createLocalRuntime({ localBaseUrl: 'http://localhost:11434', localServerName: 'Ollama', fetchImpl });
    const auth = await rt.auth();
    expect(auth.authenticated).toBe(true);
    expect(auth.detail).toContain('Ollama');
    expect(calls.map((c) => c.url)).toContain('http://localhost:11434/v1/models');
  });

  it('refuses an address that is not this computer, before any request', async () => {
    const { calls, fetchImpl } = fakeServer();
    const rt = createLocalRuntime({ localBaseUrl: 'https://models.example.com', fetchImpl });
    const auth = await rt.auth();
    expect(auth.detail).toMatch(/not on this computer/);
    expect(await rt.models()).toEqual([]);
    expect(calls).toEqual([]);
    expect(loopbackOrigin('http://192.168.1.20:8080')).toBeNull();
    expect(loopbackOrigin('http://[::1]:8080/v1')).toBe('http://[::1]:8080');
    expect(loopbackOrigin('http://user:pw@127.0.0.1:8080')).toBeNull();
  });

  it('ignores a BYOK key in the environment', async () => {
    const before = process.env.BYOK_API_KEY;
    process.env.BYOK_API_KEY = 'sk-should-never-leave';
    try {
      const { calls, fetchImpl } = fakeServer();
      const rt = createLocalRuntime({ localBaseUrl: 'http://127.0.0.1:41234', fetchImpl });
      const s = await rt.startSession(SPEC());
      await s.send('hi');
      for (const c of calls) expect(JSON.stringify(c.headers)).not.toContain('sk-should-never-leave');
    } finally {
      if (before === undefined) delete process.env.BYOK_API_KEY;
      else process.env.BYOK_API_KEY = before;
    }
  });

  it('is reachable through createRuntime and has a line of its own', () => {
    expect(createRuntime('local', { localBaseUrl: 'http://127.0.0.1:1' }).engine).toBe('local');
    expect(describeEngine('local')).toMatch(/this computer/);
  });
});

describe('the local engine: cost and models', () => {
  it('prices a turn as local, a true $0, routed as local', async () => {
    const { fetchImpl } = fakeServer();
    const rt = createLocalRuntime({ localBaseUrl: 'http://127.0.0.1:41234', fetchImpl });
    const s = await rt.startSession(SPEC());
    const events: RuntimeEvent[] = [];
    s.on((e) => events.push(e));
    await s.send('hi');
    const usage = usageOf(events);
    expect(usage.costBasis).toBe('local');
    expect(usage.costUsd).toBe(0);
    expect(usage.tokensIn).toBe(40);
    expect(usage.route?.engine).toBe('local');
    expect(events.some((e) => e.type === 'text_delta')).toBe(true);
  });

  it('serves an agent with a cloud model id on the installed model, without changing the agent', async () => {
    const { calls, fetchImpl } = fakeServer({ models: ['smollm2-360m'] });
    const rt = createLocalRuntime({ localBaseUrl: 'http://127.0.0.1:41234', fetchImpl });
    const spec = SPEC('claude-sonnet-5');
    const s = await rt.startSession(spec);
    const events: RuntimeEvent[] = [];
    s.on((e) => events.push(e));
    await s.send('hi');
    const chat = calls.find((c) => c.url.endsWith('/v1/chat/completions'));
    expect(chat?.body?.model).toBe('smollm2-360m');
    expect(chat?.headers.Authorization).toBeUndefined();
    expect(usageOf(events).route?.requested).toBe('claude-sonnet-5');
    expect(spec.model).toBe('claude-sonnet-5');
  });

  it('prefers the configured model over the first one listed', async () => {
    const { calls, fetchImpl } = fakeServer({ models: ['a-small', 'b-big'] });
    const rt = createLocalRuntime({ localBaseUrl: 'http://127.0.0.1:41234', localModel: 'b-big', fetchImpl });
    const s = await rt.startSession(SPEC('gpt-5.6-luna'));
    await s.send('hi');
    expect(calls.find((c) => c.url.endsWith('/v1/chat/completions'))?.body?.model).toBe('b-big');
  });

  it('lists what the server serves at $0, and nothing when it is down', async () => {
    const rt = createLocalRuntime({ localBaseUrl: 'http://127.0.0.1:41234', fetchImpl: fakeServer({ models: ['m1'] }).fetchImpl });
    const models = await rt.models();
    expect(models.map((m) => [m.id, m.inputUsdPerMTok, m.outputUsdPerMTok])).toEqual([['m1', 0, 0]]);
    const down = createLocalRuntime({ localBaseUrl: 'http://127.0.0.1:41234', fetchImpl: fakeServer({ health: 'down' }).fetchImpl });
    expect(await down.models()).toEqual([]);
  });

  it('turns images away before the run rather than after', () => {
    const rt = createLocalRuntime({ localBaseUrl: 'http://127.0.0.1:41234' });
    expect(rt.capabilities.images).toBe(false);
  });
});
