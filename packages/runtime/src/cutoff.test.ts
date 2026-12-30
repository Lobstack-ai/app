import { describe, expect, it } from 'vitest';

import { createByokRuntime } from './byok.js';
import { createLobstackRuntime } from './lobstack.js';
import { ToolArgsGate } from './toolArgs.js';
import { RepeatFailureGuard, type WireToolCall } from './wire.js';
import type { LocalToolSpec, RuntimeEvent, StartSessionSpec } from '@harness/core';

/*
 * The post_document loop of 2026-09-29, reproduced.
 *
 * A research bot on the Gateway wrote a whole document into one tool call, the
 * reply hit the output limit mid-argument, the arguments parsed to null, the
 * tool said "title was empty", and the model did the same thing again -- twelve
 * times, at about thirty cents a call. See "THE LOOP THE CUT-OFF PATH ENDS" in
 * toolArgs.ts for what changed.
 */

function sse(frames: unknown[]): ReadableStream<Uint8Array> {
  const text = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') + 'data: [DONE]\n\n';
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(c) {
      c.enqueue(bytes);
      c.close();
    },
  });
}

function anthropicSse(frames: { type: string; [k: string]: unknown }[]): ReadableStream<Uint8Array> {
  const text = frames.map((f) => `event: ${f.type}\ndata: ${JSON.stringify(f)}\n\n`).join('');
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(c) {
      c.enqueue(bytes);
      c.close();
    },
  });
}

const ok = (body: ReadableStream<Uint8Array>) =>
  new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });

const USAGE = { choices: [], usage: { prompt_tokens: 100, completion_tokens: 4096 }, model: 'claude-sonnet-5' };
const text = (content: string) => ({ choices: [{ delta: { content } }] });
const call = (id: string, name: string, args: string) => ({
  choices: [{ delta: { tool_calls: [{ index: 0, id, function: { name, arguments: args } }] } }],
});
const LENGTH = { choices: [{ delta: {}, finish_reason: 'length' }] };

/** Half a document: exactly what arrives when the limit is hit mid-argument. */
const CUT = '{"title":"TypeSafe AI — research brief","markdown":"# TypeSafe AI\\n\\nTypeSafe AI builds';

const SPEC = (tools: LocalToolSpec[]): StartSessionSpec => ({
  threadId: 'th_1',
  botId: 'bot_1',
  systemPrompt: 'You are a bot.',
  model: 'claude-sonnet-5',
  mcpServers: [],
  localTools: tools,
});

function collect(s: { on: (h: (e: RuntimeEvent) => void) => () => void }): RuntimeEvent[] {
  const events: RuntimeEvent[] = [];
  s.on((e) => events.push(e));
  return events;
}

/** A stand-in for the real post_document: a write, with the real empty-title answer. */
function postDocument(ran: unknown[]): LocalToolSpec {
  return {
    name: 'post_document',
    description: 'Deliver a document.',
    parameters: {
      type: 'object',
      properties: { title: { type: 'string' }, markdown: { type: 'string' } },
      required: ['title', 'markdown'],
    },
    readOnly: false,
    kind: 'artifact',
    handler: async (args) => {
      ran.push(args);
      const a = (args ?? {}) as { title?: unknown };
      if (typeof a.title !== 'string' || !a.title.trim()) return { ok: false, error: 'title was empty' };
      return { ok: true };
    },
  };
}

/** Gateway fetch that skips the model listing and records each completions body. */
function gateway(bodies: Record<string, unknown>[], reply: (round: number) => Response): typeof fetch {
  let round = 0;
  return async (url, init) => {
    if (String(url).includes('/models')) {
      return new Response(JSON.stringify({ object: 'list', data: [] }), { status: 200 });
    }
    bodies.push(JSON.parse(String(init?.body ?? '{}')));
    round += 1;
    return reply(round);
  };
}

describe('a tool call cut off at the length limit (the Gateway engine)', () => {
  it('asks the Gateway for a reply limit instead of taking its 4,096 default', async () => {
    const bodies: Record<string, unknown>[] = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: gateway(bodies, () => ok(sse([text('hi'), USAGE]))),
    });
    const s = await rt.startSession(SPEC([]));
    await s.send('hi');
    expect(bodies[0]?.max_tokens).toBe(8192);
  });

  it('never runs the tool or raises an approval, and tells the model the real reason', async () => {
    const ran: unknown[] = [];
    const bodies: Record<string, unknown>[] = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: gateway(bodies, (round) =>
        round === 1
          ? ok(sse([text('Here is the brief.'), call('c1', 'post_document', CUT), LENGTH, USAGE]))
          : ok(sse([text('I will post it in two parts.'), USAGE])),
      ),
    });
    const s = await rt.startSession(SPEC([postDocument(ran)]));
    const events = collect(s);
    await s.send('write the brief');

    expect(ran).toEqual([]);
    expect(events.some((e) => e.type === 'permission')).toBe(false);
    const end = events.find((e) => e.type === 'tool_end');
    expect(end?.type === 'tool_end' && end.ok).toBe(false);
    expect(end?.type === 'tool_end' && end.error).toMatch(/length limit/);
    // It never ran, and says so: the daemon does not count it as reading anything (core taint.ts).
    expect(end?.type === 'tool_end' && end.notRun).toBe(true);

    // What the model read on the next round: the cause, and no half-document.
    const messages = bodies[1]?.messages as { role: string; content?: unknown; tool_calls?: WireToolCall[] }[];
    const assistant = messages.find((m) => m.role === 'assistant' && m.tool_calls);
    expect(assistant?.tool_calls?.[0]?.function.arguments).toBe('{}');
    const result = messages.find((m) => m.role === 'tool');
    expect(String(result?.content)).toMatch(/cut off/);
    expect(String(result?.content)).toMatch(/add_part/);
    expect(String(result?.content)).toMatch(/Part 1/);
    expect(String(result?.content)).not.toMatch(/title was empty/);
  });

  it('stops after the same failure three times instead of twelve', async () => {
    const ran: unknown[] = [];
    const bodies: Record<string, unknown>[] = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: gateway(bodies, (round) => ok(sse([call(`c${round}`, 'post_document', CUT), LENGTH, USAGE]))),
    });
    const s = await rt.startSession(SPEC([postDocument(ran)]));
    const events = collect(s);
    await s.send('write the brief');

    // Three tries, then one call with tools off to answer with what there is.
    // This fake ignores that and asks for the tool again, so the turn ends
    // with the reason it stopped.
    expect(bodies).toHaveLength(4);
    expect(bodies[3]!.tool_choice).toBe('none');
    const err = events.find((e) => e.type === 'error');
    expect(err?.type === 'error' && err.message).toMatch(/post_document failed the same way 3 times/);
  });

  it('stops a tool that answers the same error three times, even with readable arguments', async () => {
    // The original symptom: arguments the schema accepts, and a handler that
    // says "title was empty" every time. (`{}` no longer reaches the handler:
    // it is missing both required fields, so the schema check answers it.)
    const ran: unknown[] = [];
    const bodies: Record<string, unknown>[] = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: gateway(bodies, (round) => ok(sse([call(`c${round}`, 'post_document', '{"title":"","markdown":""}'), USAGE]))),
    });
    const tool = { ...postDocument(ran), readOnly: true };
    const s = await rt.startSession(SPEC([tool]));
    const events = collect(s);
    await s.send('write the brief');

    expect(ran).toHaveLength(3);
    const err = events.find((e) => e.type === 'error');
    expect(err?.type === 'error' && err.message).toMatch(/title was empty/);
  });

  it('puts a blank line between what the model said in one round and the next', async () => {
    const bodies: Record<string, unknown>[] = [];
    const clock: LocalToolSpec = {
      name: 'get_time',
      description: 'read the clock',
      parameters: { type: 'object', properties: {} },
      readOnly: true,
      handler: async () => '12:00',
    };
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: gateway(bodies, (round) =>
        round === 1
          ? ok(sse([text('Checking the clock.'), call('c1', 'get_time', '{}'), USAGE]))
          : ok(sse([text('It is 12:00.'), USAGE])),
      ),
    });
    const s = await rt.startSession(SPEC([clock]));
    const events = collect(s);
    await s.send('time?');

    const streamed = events
      .filter((e): e is Extract<RuntimeEvent, { type: 'text_delta' }> => e.type === 'text_delta')
      .map((e) => e.text)
      .join('');
    expect(streamed).toBe('Checking the clock.\n\nIt is 12:00.');
  });
});

describe('a tool call cut off at the length limit (bring your own key, Anthropic)', () => {
  it('keeps the unfinished call and answers it with the reason, instead of dropping it silently', async () => {
    const ran: unknown[] = [];
    let round = 0;
    const rt = createByokRuntime({
      apiKey: 'sk-ant-test',
      vendor: 'anthropic',
      fetchImpl: async () => {
        round += 1;
        if (round > 1) {
          return ok(
            anthropicSse([
              { type: 'message_start', message: { model: 'claude-sonnet-5', usage: { input_tokens: 10, output_tokens: 0 } } },
              { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
              { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Posting it in parts.' } },
              { type: 'content_block_stop', index: 0 },
              { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } },
              { type: 'message_stop' },
            ]),
          );
        }
        return ok(
          anthropicSse([
            { type: 'message_start', message: { model: 'claude-sonnet-5', usage: { input_tokens: 10, output_tokens: 0 } } },
            { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'post_document', input: {} } },
            { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: CUT } },
            { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 8192 } },
            { type: 'message_stop' },
          ]),
        );
      },
    });
    const s = await rt.startSession(SPEC([postDocument(ran)]));
    const events = collect(s);
    await s.send('write the brief');

    expect(ran).toEqual([]);
    const end = events.find((e) => e.type === 'tool_end');
    expect(end?.type === 'tool_end' && end.error).toMatch(/length limit/);
    expect(end?.type === 'tool_end' && end.notRun).toBe(true);
    expect(events.find((e) => e.type === 'message')).toEqual({ type: 'message', text: 'Posting it in parts.' });
  });
});

describe('reading cut-off calls (ToolArgsGate.take) and RepeatFailureGuard', () => {
  const c = (id: string, args: string): WireToolCall => ({ id, type: 'function', function: { name: 't', arguments: args } });
  const reason = (g: ToolArgsGate, call: WireToolCall) => {
    const v = g.check(call, undefined);
    return v.ok ? null : v.stepError;
  };

  it('leaves good calls and argument-free calls alone', () => {
    const g = new ToolArgsGate();
    const calls = [c('a', '{"x":1}'), c('b', ''), c('d', '{}')];
    g.take(calls, { hitLength: false, finished: true });
    expect(calls.map((x) => x.function.arguments)).toEqual(['{"x":1}', '', '{}']);
    expect(calls.map((x) => g.check(x, undefined).ok)).toEqual([true, true, true]);
  });

  it('marks an unclosed object as cut off even without a length signal, and junk as invalid', () => {
    const g = new ToolArgsGate();
    const calls = [c('a', '{"x":"abc'), c('b', 'not json'), c('d', 'null'), c('e', '[1]')];
    g.take(calls, { hitLength: false, finished: false });
    expect(reason(g, calls[0]!)).toMatch(/length limit/);
    for (const x of calls.slice(1)) expect(reason(g, x)).toMatch(/not valid JSON/);
    expect(calls.every((x) => x.function.arguments === '{}')).toBe(true);
  });

  it('only stops on the same tool, arguments and error', () => {
    const g = new RepeatFailureGuard(3);
    expect(g.note('t', '{}', 'boom')).toBeNull();
    expect(g.note('t', '{"x":1}', 'boom')).toBeNull();
    expect(g.note('t', '{}', 'other')).toBeNull();
    expect(g.note('t', '{}', 'boom')).toBeNull();
    expect(g.note('t', '{}', 'boom')).toMatch(/3 times/);
    g.reset();
    expect(g.note('t', '{}', 'boom')).toBeNull();
  });
});
