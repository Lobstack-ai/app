import { describe, expect, it } from 'vitest';
import type { StartSessionSpec } from '@harness/core';
import { createLobstackRuntime } from './lobstack.js';
import { cleanRunId, RUN_ID_HEADER, RUN_ID_PATTERN, RunFinisher, runIdHeaders } from './runFinish.js';

/*
 * Run identity on the Gateway: the id on every model call, and one finish
 * call when the run ends -- fire-and-forget, once, and never again after the
 * Gateway says it has no such route.
 */

const SPEC = (runId?: () => string | null): StartSessionSpec => ({
  threadId: 'th_1',
  botId: 'bot_1',
  systemPrompt: 'You are a bot.',
  model: 'claude-sonnet-5',
  mcpServers: [],
  localTools: [],
  ...(runId ? { runId } : {}),
});

function sse(frames: unknown[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const text = `${frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('')}data: [DONE]\n\n`;
  return new ReadableStream({
    start(c) {
      c.enqueue(enc.encode(text));
      c.close();
    },
  });
}

const reply = (): Response =>
  new Response(sse([{ choices: [{ delta: { content: 'ok' } }] }, { choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 } }]), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

/** A Gateway that answers completions, lists no models, and answers finish with `finish`. */
function fakeGateway(finish: () => Response | Promise<Response>): { fetchImpl: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    const u = String(url);
    seen.push({
      url: u,
      method: String(init?.method ?? 'GET'),
      headers: { ...((init?.headers as Record<string, string>) ?? {}) },
      body: typeof init?.body === 'string' ? init.body : '',
    });
    if (u.includes('/models')) return new Response(JSON.stringify({ data: [] }), { status: 200 });
    if (u.includes('/finish')) return finish();
    return reply();
  };
  return { fetchImpl, seen };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('run identity on the Lobstack Gateway', () => {
  it('only lets a plain id into a header', () => {
    expect(cleanRunId('run_0123456789abcdef0123')).toBe('run_0123456789abcdef0123');
    expect(cleanRunId('  run_abc  ')).toBe('run_abc');
    expect(cleanRunId('run abc')).toBeNull();
    expect(cleanRunId('run_\nabc')).toBeNull();
    expect(cleanRunId('')).toBeNull();
    expect(cleanRunId(null)).toBeNull();
    expect(cleanRunId('x'.repeat(129))).toBeNull();
    expect(cleanRunId('x'.repeat(128))).toBe('x'.repeat(128));
    // The Gateway's own pattern (lobstack.ai #488): its punctuation is allowed, but never first.
    expect(cleanRunId('run.a:b-c_d')).toBe('run.a:b-c_d');
    expect(cleanRunId('_run')).toBeNull();
    expect(cleanRunId('-run')).toBeNull();
    expect(cleanRunId('.run')).toBeNull();
    expect(cleanRunId('run/1')).toBeNull();
    expect(runIdHeaders('run_1')).toEqual({ [RUN_ID_HEADER]: 'run_1' });
    expect(runIdHeaders('bad id')).toEqual({});
  });

  it('sends the run id on every model call, read per call', async () => {
    const { fetchImpl, seen } = fakeGateway(() => new Response(null, { status: 204 }));
    const rt = createLobstackRuntime({ apiKey: 'lsk_live_test', fetchImpl });
    let runId: string | null = 'run_first';
    const s = await rt.startSession(SPEC(() => runId));
    await s.send('one');
    runId = 'run_second';
    await s.send('two');
    runId = null;
    await s.send('three');
    const calls = seen.filter((x) => x.url.includes('/chat/completions'));
    expect(calls.map((c) => c.headers[RUN_ID_HEADER])).toEqual(['run_first', 'run_second', undefined]);
  });

  it('tells the Gateway once when a run that used it ends, and returns at once', async () => {
    const { fetchImpl, seen } = fakeGateway(() => new Response(null, { status: 204 }));
    const rt = createLobstackRuntime({ apiKey: 'lsk_live_test', baseUrl: 'https://www.lobstack.ai', fetchImpl });
    const s = await rt.startSession(SPEC(() => 'run_abc'));
    await s.send('hi');

    const before = seen.length;
    const out = rt.finishRun!('run_abc', 'done');
    expect(out).toBeUndefined(); // nothing to await
    rt.finishRun!('run_abc', 'done'); // a second end is not a second call
    await tick();
    const finishes = seen.slice(before).filter((x) => x.url.includes('/finish'));
    expect(finishes).toHaveLength(1);
    expect(finishes[0]).toMatchObject({
      url: 'https://www.lobstack.ai/api/gateway/v1/runs/run_abc/finish',
      method: 'POST',
    });
    expect(finishes[0]!.headers.Authorization).toBe('Bearer lsk_live_test');
    // The status and nothing else.
    expect(JSON.parse(finishes[0]!.body)).toEqual({ status: 'done' });
  });

  it('does not call for a run whose calls never went to the Gateway', async () => {
    const { fetchImpl, seen } = fakeGateway(() => new Response(null, { status: 204 }));
    const rt = createLobstackRuntime({ apiKey: 'lsk_live_test', fetchImpl });
    rt.finishRun!('run_never_used', 'failed');
    await tick();
    expect(seen.filter((x) => x.url.includes('/finish'))).toHaveLength(0);
  });

  it('every id the app makes fits the Gateway pattern', async () => {
    const { newId } = await import('@harness/core');
    for (let i = 0; i < 200; i += 1) expect(newId('run')).toMatch(RUN_ID_PATTERN);
  });

  it('stops calling for the session after a 404, 405 or 503 (RUNS_NOT_MIGRATED), and never retries', async () => {
    for (const status of [404, 405, 503]) {
      const { fetchImpl, seen } = fakeGateway(() => new Response('no', { status }));
      const rt = createLobstackRuntime({ apiKey: 'lsk_live_test', fetchImpl });
      const s = await rt.startSession(SPEC(() => current));
      let current = 'run_1';
      await s.send('a');
      rt.finishRun!('run_1', 'done');
      await tick();
      current = 'run_2';
      await s.send('b');
      rt.finishRun!('run_2', 'cancelled');
      await tick();
      expect(seen.filter((x) => x.url.includes('/finish')).map((x) => x.url)).toEqual([
        'https://lobstack.ai/api/gateway/v1/runs/run_1/finish',
      ]);
    }
  });

  it('takes an already-finished 200 or a 400 as an answer: no retry, and later runs are still told', async () => {
    const answers = [
      new Response(JSON.stringify({ ok: true, already_finished: true }), { status: 200 }),
      new Response(JSON.stringify({ error: { code: 'RUN_ID_INVALID' } }), { status: 400 }),
      new Response(null, { status: 200 }),
    ];
    const sent: string[] = [];
    const warnings: string[] = [];
    const finisher = new RunFinisher({
      baseUrl: 'https://x.test',
      apiKey: 'k',
      client: 'c',
      warn: (m) => warnings.push(m),
      send: async (url) => {
        sent.push(url);
        return answers.shift()!;
      },
    });
    for (const id of ['run_1', 'run_2', 'run_3']) {
      finisher.noteUsed(id);
      finisher.finish(id, 'done');
      await tick();
    }
    expect(sent.map((u) => u.split('/').at(-2))).toEqual(['run_1', 'run_2', 'run_3']);
    expect(finisher.supported).toBe(true);
    // The 400 is a bug here, said once.
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/400.*run_2.*not retried/);
    finisher.noteUsed('run_4');
    answers.push(new Response(null, { status: 400 }));
    finisher.finish('run_4', 'failed');
    await tick();
    expect(warnings).toHaveLength(1);
  });

  it('keeps calling after another failure, once per run, without retrying', async () => {
    let n = 0;
    const finisher = new RunFinisher({
      baseUrl: 'https://x.test',
      apiKey: 'k',
      client: 'lobstack-app',
      send: async () => {
        n += 1;
        if (n === 1) throw new Error('offline');
        return new Response(null, { status: 500 });
      },
    });
    finisher.noteUsed('run_1');
    finisher.noteUsed('run_2');
    finisher.finish('run_1', 'failed');
    await tick();
    finisher.finish('run_2', 'done');
    await tick();
    expect(n).toBe(2);
    expect(finisher.supported).toBe(true);
  });

  it('never throws, even when sending does', () => {
    const finisher = new RunFinisher({
      baseUrl: 'https://x.test',
      apiKey: 'k',
      client: 'c',
      send: () => {
        throw new Error('sync boom');
      },
    });
    finisher.noteUsed('run_1');
    expect(() => finisher.finish('run_1', 'done')).not.toThrow();
  });

  it('gives a finish call a short timeout of its own', async () => {
    let signal: AbortSignal | undefined;
    const finisher = new RunFinisher({
      baseUrl: 'https://x.test',
      apiKey: 'k',
      client: 'c',
      timeoutMs: 20,
      send: (_u, init) => {
        signal = init.signal ?? undefined;
        return new Promise(() => undefined); // never answers
      },
    });
    finisher.noteUsed('run_1');
    finisher.finish('run_1', 'done');
    expect(signal).toBeDefined();
    await new Promise((r) => setTimeout(r, 60));
    expect(signal!.aborted).toBe(true);
  });
});

/*
 * The other engines are held by what their source does not do: none reads
 * the run id, and none names the header. Copilot cannot be driven headless
 * here, so this is the check for it (BYOK is also driven, in byok.test.ts).
 */
describe('engines that are not the Gateway', () => {
  it('never read the run id or name its header', async () => {
    const { readFileSync } = await import('node:fs');
    for (const file of ['./copilot.ts', './byok.ts', './mock.ts']) {
      const src = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(src, file).not.toMatch(/\.runId\?\.\(|runIdHeaders|x-lobstack-run-id|RUN_ID_HEADER/);
    }
  });
});
