import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { createLobstackRuntime } from './lobstack.js';
import { McpPool } from './mcp.js';
import { MAX_TOOL_NAME, normalizeToolSchema, wireToolName } from './toolSchema.js';
import type { McpServerSpec, RuntimeEvent, StartSessionSpec } from '@harness/core';

/*
 * The Higgsfield "No reply" of 2026-09-30, and every other tool shape that
 * takes a whole request down. See toolSchema.ts.
 */

const AWKWARD = fileURLToPath(new URL('./__fixtures__/awkward-mcp-server.mjs', import.meta.url));
const spec = (name = 'higgsfield'): McpServerSpec => ({
  name,
  transport: 'stdio',
  command: process.execPath,
  args: [AWKWARD],
});

/** What Anthropic and OpenAI check before they run a model at all. */
function providerProblems(tools: { name: string; parameters: Record<string, unknown> }[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of tools) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(t.name)) out.push(`${t.name}: bad name`);
    if (seen.has(t.name)) out.push(`${t.name}: duplicate`);
    seen.add(t.name);
    const p = t.parameters;
    if (p.type !== 'object') out.push(`${t.name}: top-level type is not object`);
    for (const k of ['oneOf', 'anyOf', 'allOf']) if (k in p) out.push(`${t.name}: top-level ${k}`);
  }
  return out;
}

const pools: McpPool[] = [];
afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.close()));
});

describe('connector tools every provider accepts', () => {
  it('turns every awkward tool from a real server into one no provider rejects', async () => {
    const pool = await McpPool.connect([spec()]);
    pools.push(pool);
    const tools = pool.tools();
    expect(tools).toHaveLength(7);
    expect(providerProblems(tools.map((t) => ({ name: t.wireName, parameters: t.parameters })))).toEqual([]);
  });

  it('keeps what the model needs to know from a "one of these shapes" tool', async () => {
    const pool = await McpPool.connect([spec()]);
    pools.push(pool);
    const video = pool.tools().find((t) => t.tool === 'generate_video')!;
    const p = video.parameters as { properties: Record<string, unknown>; required?: string[]; description?: string };
    expect(Object.keys(p.properties).sort()).toEqual(['duration', 'image_url', 'prompt']);
    // Neither field is required by every shape, so neither is required.
    expect(p.required).toBeUndefined();
    expect(p.description).toMatch(/From text \(prompt\)/);
    expect(p.description).toMatch(/From an image \(image_url, prompt\?\)/);
    expect(p).not.toHaveProperty('$schema');
  });

  it('reaches the right tool through a shortened or de-duplicated name', async () => {
    const pool = await McpPool.connect([spec()]);
    pools.push(pool);
    for (const t of pool.tools()) {
      expect(t.wireName.length).toBeLessThanOrEqual(MAX_TOOL_NAME);
      const r = await pool.call(t.wireName, {});
      expect(r.text).toContain(`ran:${t.tool}:`);
    }
  });

  it('merges allOf with every requirement, and fixes a missing or nullable type', () => {
    expect(
      normalizeToolSchema({
        allOf: [
          { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
          { type: 'object', properties: { b: { type: 'number' } }, required: ['b'] },
        ],
      }),
    ).toEqual({ type: 'object', properties: { a: { type: 'string' }, b: { type: 'number' } }, required: ['a', 'b'] });
    expect(normalizeToolSchema({})).toEqual({ type: 'object', properties: {} });
    expect(normalizeToolSchema(undefined)).toEqual({ type: 'object', properties: {} });
    expect(normalizeToolSchema({ type: ['object', 'null'], properties: { x: {} } }).type).toBe('object');
  });

  it('leaves nested oneOf alone, and never mutates the original', () => {
    const original = {
      type: 'object',
      properties: { size: { oneOf: [{ type: 'string' }, { type: 'number' }] } },
      required: ['size', 'gone'],
    };
    const copy = JSON.parse(JSON.stringify(original));
    const out = normalizeToolSchema(original);
    expect(out.properties).toEqual(original.properties);
    expect(out.required).toEqual(['size']); // a requirement for a field that does not exist is dropped
    expect(original).toEqual(copy);
  });

  it('makes names safe, short and unique', () => {
    const taken = new Set<string>();
    const a = wireToolName('srv', 'a.b', taken);
    const b = wireToolName('srv', 'a_b', taken);
    const long1 = wireToolName('server', 'x'.repeat(80) + '1', taken);
    const long2 = wireToolName('server', 'x'.repeat(80) + '2', taken);
    expect(a).toBe('srv__a_b');
    expect(b).not.toBe(a);
    expect(long1).not.toBe(long2);
    for (const n of [a, b, long1, long2]) expect(n).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  });
});

/*
 * End to end: a fake Gateway that refuses a request the way Anthropic did,
 * a real awkward MCP server, and the real Lobstack engine.
 */
function sse(frames: unknown[]): Response {
  const text = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
const USAGE = { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 }, model: 'claude-sonnet-5' };
const SPEC = (servers: McpServerSpec[]): StartSessionSpec => ({
  threadId: 'th_1',
  botId: 'bot_1',
  systemPrompt: 'You are a bot.',
  model: 'claude-sonnet-5',
  mcpServers: servers,
  localTools: [],
});
function collect(s: { on: (h: (e: RuntimeEvent) => void) => () => void }): RuntimeEvent[] {
  const events: RuntimeEvent[] = [];
  s.on((e) => events.push(e));
  return events;
}

/** Answers like the real Gateway: an error frame inside a 200 stream. */
function anthropicLikeGateway(reply: (round: number) => Response): typeof fetch {
  let round = 0;
  return async (url, init) => {
    if (String(url).includes('/models')) return new Response(JSON.stringify({ object: 'list', data: [] }));
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      tools?: { function: { name: string; parameters: Record<string, unknown> } }[];
    };
    const problems = providerProblems((body.tools ?? []).map((t) => t.function));
    if (problems.length > 0) {
      return sse([
        {
          error: {
            message: `provider error 400: tools input_schema does not support oneOf, allOf, or anyOf at the top level (${problems[0]})`,
            type: 'validation',
            code: 400,
            request_id: 'req_test',
          },
        },
      ]);
    }
    round += 1;
    return reply(round);
  };
}

describe('the Higgsfield bot, end to end', () => {
  it('can call a connector whose tools used to take every request down', async () => {
    let wire = '';
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: anthropicLikeGateway((round) => {
        if (round === 1) {
          return sse([
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      { index: 0, id: 'c1', function: { name: wire, arguments: '{"prompt":"a lobster in space"}' } },
                    ],
                  },
                },
              ],
            },
            USAGE,
          ]);
        }
        return sse([{ choices: [{ delta: { content: 'Your video is on its way.' } }] }, USAGE]);
      }),
    });
    const session = await rt.startSession(SPEC([spec()]));
    // The name the model is offered for generate_video.
    const pool = await McpPool.connect([spec()]);
    pools.push(pool);
    wire = pool.tools().find((t) => t.tool === 'generate_video')!.wireName;

    const events: RuntimeEvent[] = [];
    session.on((e) => {
      events.push(e);
      // A connector tool with no read-only annotation asks first; approve it.
      if (e.type === 'permission') {
        const id = e.ask.requestId;
        setTimeout(() => session.decide(id, { decision: 'approve_once' }), 0);
      }
    });
    await session.send('make a video');

    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    const end = events.find((e) => e.type === 'tool_end');
    expect(end?.type === 'tool_end' && end.ok).toBe(true);
    expect(end?.type === 'tool_end' && String(end.result)).toContain('ran:generate_video:{"prompt":"a lobster in space"}');
    expect(events.find((e) => e.type === 'message')).toEqual({ type: 'message', text: 'Your video is on its way.' });
    await session.close();
  });

  it('shows the Gateway’s error instead of "No reply" when a request is refused', async () => {
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: async (url) =>
        String(url).includes('/models')
          ? new Response(JSON.stringify({ object: 'list', data: [] }))
          : sse([{ error: { message: 'provider error 400: something the provider refused', request_id: 'req_9' } }]),
    });
    const s = await rt.startSession(SPEC([]));
    const events = collect(s);
    await s.send('hi');
    const err = events.find((e) => e.type === 'error');
    expect(err?.type === 'error' && err.message).toBe('provider error 400: something the provider refused (request req_9)');
    expect(events.some((e) => e.type === 'message')).toBe(false);
  });

  it('calls an empty stream a failure, not an answer', async () => {
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: async (url) =>
        String(url).includes('/models') ? new Response(JSON.stringify({ object: 'list', data: [] })) : sse([]),
    });
    const s = await rt.startSession(SPEC([]));
    const events = collect(s);
    await s.send('hi');
    const err = events.find((e) => e.type === 'error');
    expect(err?.type === 'error' && err.message).toMatch(/sent back nothing/);
  });
});
