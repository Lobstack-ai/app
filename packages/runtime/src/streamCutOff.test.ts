import { describe, expect, it } from 'vitest';

import type { RuntimeEvent, StartSessionSpec } from '@harness/core';
import { createByokRuntime } from './byok.js';
import { createLobstackRuntime } from './lobstack.js';
import { STREAM_CUT_OFF } from './wire.js';

/**
 * A reply whose stream just stops is not the model's whole answer.
 *
 * Found by the trajectory fuzz (server src/trajectories/fuzz.test.ts): a body
 * that ended cleanly part-way through a sentence -- no finish reason, no
 * `[DONE]`, no `message_stop` -- was stored as the reply, and the run was
 * marked done. Every engine that reads its own stream now fails the turn with
 * STREAM_CUT_OFF instead. A host that sends only one of the end markers is
 * still read as finished.
 */

const SPEC: StartSessionSpec = { threadId: 'th_1', botId: 'bot_1', systemPrompt: 'You are an agent.', model: 'claude-sonnet-5', mcpServers: [], localTools: [] };

function body(text: string): Response {
  return new Response(new TextEncoder().encode(text), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
const data = (v: unknown): string => `data: ${JSON.stringify(v)}\n\n`;
const named = (v: { type: string }): string => `event: ${v.type}\n${data(v)}`;

const HALF = [data({ choices: [{ delta: { content: 'The renewal for Dana is con' } }] })].join('');
const USAGE = data({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 }, model: 'claude-sonnet-5' });

async function turn(engine: 'byok-openai' | 'byok-anthropic' | 'gateway', sse: string): Promise<RuntimeEvent[]> {
  const fetchImpl = (async (url: string | URL | Request) =>
    String(url).includes('/models') ? new Response('{"data":[]}', { status: 200 }) : body(sse)) as typeof fetch;
  const rt =
    engine === 'gateway'
      ? createLobstackRuntime({ apiKey: 'lsk_live_test', fetchImpl })
      : createByokRuntime({ apiKey: 'sk-test', vendor: engine === 'byok-openai' ? 'openai' : 'anthropic', fetchImpl });
  const s = await rt.startSession(SPEC);
  const events: RuntimeEvent[] = [];
  s.on((e) => events.push(e));
  await s.send('Is the renewal done?');
  await s.close();
  return events;
}

const errorOf = (events: RuntimeEvent[]): string | undefined => events.flatMap((e) => (e.type === 'error' ? [e.message] : [])).at(0);
const messageOf = (events: RuntimeEvent[]): string | undefined => events.flatMap((e) => (e.type === 'message' ? [e.text] : [])).at(0);

describe('a stream that stops part-way through the reply', () => {
  it.each(['byok-openai', 'gateway'] as const)('%s, Chat Completions: the turn fails, saying the reply was cut off', async (engine) => {
    const events = await turn(engine, HALF + USAGE);
    expect(errorOf(events)).toBe(STREAM_CUT_OFF);
    expect(messageOf(events)).toBeUndefined();
    // What the vendor read is still reported, marked incomplete.
    const usage = events.find((e) => e.type === 'usage');
    expect(usage?.type === 'usage' && usage.usage.incomplete).toBe(true);
  });

  it('byok-anthropic, Messages: the turn fails, saying the reply was cut off', async () => {
    const sse =
      named({ type: 'message_start', message: { model: 'claude-sonnet-5', usage: { input_tokens: 10, output_tokens: 0 } } } as { type: string }) +
      named({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } as { type: string }) +
      named({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'The renewal for Dana is con' } } as { type: string });
    const events = await turn('byok-anthropic', sse);
    expect(errorOf(events)).toBe(STREAM_CUT_OFF);
    expect(messageOf(events)).toBeUndefined();
  });
});

describe('a complete reply is still a reply (the controls)', () => {
  const finish = data({ choices: [{ delta: {}, finish_reason: 'stop' }] });
  it.each([
    ['a finish reason and [DONE]', HALF + finish + USAGE + 'data: [DONE]\n\n'],
    ['a finish reason and no [DONE] (some hosts)', HALF + finish + USAGE],
    ['[DONE] and no finish reason (some hosts)', HALF + USAGE + 'data: [DONE]\n\n'],
  ])('Chat Completions with %s', async (_name, sse) => {
    for (const engine of ['byok-openai', 'gateway'] as const) {
      const events = await turn(engine, sse);
      expect(errorOf(events), engine).toBeUndefined();
      expect(messageOf(events), engine).toBe('The renewal for Dana is con');
    }
  });

  it('Messages with a stop reason and message_stop', async () => {
    const sse =
      named({ type: 'message_start', message: { model: 'claude-sonnet-5', usage: { input_tokens: 10, output_tokens: 0 } } } as { type: string }) +
      named({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } as { type: string }) +
      named({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Done.' } } as { type: string }) +
      named({ type: 'content_block_stop', index: 0 } as { type: string }) +
      named({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } } as { type: string }) +
      named({ type: 'message_stop' });
    const events = await turn('byok-anthropic', sse);
    expect(errorOf(events)).toBeUndefined();
    expect(messageOf(events)).toBe('Done.');
  });
});
