import { describe, expect, it } from 'vitest';
import type { LocalToolSpec, RuntimeEvent, StartSessionSpec } from '@harness/core';

import { createByokRuntime } from './byok.js';
import { createLobstackRuntime } from './lobstack.js';
import { ToolArgsGate, argProblems, canValidate, dropStrictNulls, strictParameters } from './toolArgs.js';
import { toWireTools, type WireToolCall } from './wire.js';
import type { McpTool } from './mcp.js';

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

/** The shape of the real `add_rows`: a table, and rows of named cells. */
const ADD_ROWS = {
  type: 'object',
  properties: {
    table: { type: 'string', description: 'Table name' },
    rows: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, email: { type: 'string', format: 'email' }, score: { type: 'integer', minimum: 0 } },
        required: ['name'],
      },
      minItems: 1,
    },
    dedupe: { type: 'boolean' },
    mode: { type: 'string', enum: ['append', 'upsert'] },
  },
  required: ['table', 'rows'],
};

/** The same tool written closed everywhere: the only kind strict mode may be offered. */
const ADD_ROWS_CLOSED = {
  ...ADD_ROWS,
  properties: {
    ...ADD_ROWS.properties,
    rows: { ...ADD_ROWS.properties.rows, items: { ...ADD_ROWS.properties.rows.items, additionalProperties: false } },
  },
  additionalProperties: false,
};

const call = (id: string, name: string, args: string): WireToolCall => ({ id, type: 'function', function: { name, arguments: args } });

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

describe('argProblems', () => {
  it('passes arguments that fit', () => {
    expect(argProblems(ADD_ROWS, { table: 'Leads', rows: [{ name: 'Acme', score: 3 }] })).toEqual([]);
  });

  it('says exactly what is wrong, by path', () => {
    const p = argProblems(ADD_ROWS, { rows: [{ email: 'x' }, { name: 'B', score: '7' }], mode: 'merge', extra: 1 });
    expect(p).toContain('"table" is required and was not sent');
    expect(p).toContain('rows[0]: "name" is required and was not sent');
    expect(p).toContain('rows[1].score must be integer');
    expect(p).toContain('mode must be one of "append", "upsert"');
    // Not closed, so an extra field is allowed by THIS schema.
    expect(p.join('\n')).not.toMatch(/extra/);
  });

  it('keeps the value-narrowing keywords strict mode cannot carry', () => {
    expect(argProblems(ADD_ROWS, { table: 'Leads', rows: [] })).toEqual(['rows must NOT have fewer than 1 items']);
    expect(argProblems(ADD_ROWS, { table: 'Leads', rows: [{ name: 'A', score: -1 }] })).toEqual(['rows[0].score must be >= 0']);
  });

  it('names a field the tool does not take when the schema is closed', () => {
    const closed = { type: 'object', properties: { q: { type: 'string' } }, additionalProperties: false };
    expect(argProblems(closed, { q: 'x', limit: 5 })).toEqual(['"limit" is not one of this tool’s parameters']);
  });

  it('refuses anything that is not an object', () => {
    expect(argProblems(ADD_ROWS, null)[0]).toMatch(/must be a JSON object, not null/);
    expect(argProblems(ADD_ROWS, [1])[0]).toMatch(/not an array/);
  });

  it('does not judge a call by a schema it cannot read', () => {
    const remoteRef = { type: 'object', properties: { a: { $ref: 'https://example.com/schema.json' } } };
    expect(canValidate(remoteRef)).toBe(false);
    expect(argProblems(remoteRef, { a: 1 })).toEqual([]);
    // Unknown keywords and formats are ignored, not refused.
    expect(argProblems({ type: 'object', 'x-ui': { hidden: true }, properties: { d: { type: 'string', format: 'made-up' } } }, { d: 'x' })).toEqual([]);
  });

  it('reads a 2020-12 tuple as a tuple, not as "no items allowed"', () => {
    const tuple = { type: 'object', properties: { at: { type: 'array', prefixItems: [{ type: 'number' }, { type: 'number' }], items: false } }, required: ['at'] };
    expect(argProblems(tuple, { at: [41.8, -87.6] })).toEqual([]);
    expect(argProblems(tuple, { at: [41.8, -87.6, 3] })).not.toEqual([]);
    expect(argProblems(tuple, { at: [41.8, 'x'] })).toEqual(['at[1] must be number']);
    // Declared 2020-12: read by that draft even with no prefixItems in sight.
    const declared = { $schema: 'https://json-schema.org/draft/2020-12/schema', ...tuple };
    expect(argProblems(declared, { at: [1, 2] })).toEqual([]);
    // `$defs` alone is read the same by both drafts; a draft-07 tuple beside it still validates.
    const defs07 = {
      type: 'object',
      properties: { a: { $ref: '#/$defs/x' }, pair: { type: 'array', items: [{ type: 'string' }, { type: 'number' }] } },
      $defs: { x: { type: 'string' } },
    };
    expect(canValidate(defs07)).toBe(true);
    expect(argProblems(defs07, { a: 1, pair: ['x', 1] })).toEqual(['a must be string']);
  });
});

/* ------------------------------------------------------------------ */
/* Strict schemas                                                      */
/* ------------------------------------------------------------------ */

describe('strictParameters', () => {
  it('keeps a closed tool closed, requires every field, and makes optional ones nullable', () => {
    const s = strictParameters(ADD_ROWS_CLOSED)!;
    expect(s.additionalProperties).toBe(false);
    expect(s.required).toEqual(['table', 'rows', 'dedupe', 'mode']);
    const props = s.properties as Record<string, Record<string, unknown>>;
    expect(props.table!.type).toBe('string');
    expect(props.dedupe!.type).toEqual(['boolean', 'null']);
    expect(props.mode).toEqual({ type: ['string', 'null'], enum: ['append', 'upsert', null] });
    const row = (props.rows!.items as Record<string, unknown>);
    expect(row.required).toEqual(['name', 'email', 'score']);
    expect(row.additionalProperties).toBe(false);
    // Value-only keywords are left to argProblems.
    expect(JSON.stringify(s)).not.toMatch(/minItems|minimum|format/);
  });

  it('accepts a tool that takes nothing only when it says so', () => {
    const none = { type: 'object', properties: {}, additionalProperties: false };
    expect(strictParameters(none)).toEqual({ type: 'object', properties: {}, required: [], additionalProperties: false });
    // No properties and not closed is "any object", not "nothing".
    expect(strictParameters({ type: 'object', properties: {} })).toBeNull();
  });

  it('never closes an object the tool left open', () => {
    const open = [
      { type: 'object' }, // any object: what many connectors declare
      { type: 'object', properties: { q: { type: 'string' } } }, // additionalProperties unset is open
      { type: 'object', properties: { q: { type: 'string' } }, additionalProperties: true },
      ADD_ROWS, // open at the top and in each row
      { ...ADD_ROWS, additionalProperties: false }, // closed at the top, rows still open
    ];
    for (const s of open) expect(strictParameters(s), JSON.stringify(s)).toBeNull();
  });

  it('never offers strict to a tool with an optional field that may already be null', () => {
    const base = { type: 'object', properties: { id: { type: 'string' } } as Record<string, unknown>, required: ['id'], additionalProperties: false };
    const nullables = [
      { type: ['string', 'null'] },
      { type: 'string', nullable: true },
      { anyOf: [{ type: 'string' }, { type: 'null' }] },
      { type: 'string', enum: ['a', 'b', null] },
    ];
    for (const due of nullables) {
      const s = { ...base, properties: { ...base.properties, due } };
      expect(strictParameters(s), JSON.stringify(due)).toBeNull();
    }
    // A REQUIRED field that may be null is unambiguous, and keeps its null.
    const req = { ...base, properties: { ...base.properties, due: { type: 'string', nullable: true } }, required: ['id', 'due'] };
    expect((strictParameters(req)!.properties as Record<string, unknown>).due).toEqual({ type: ['string', 'null'] });
  });

  it('gives up, rather than change what a tool means, on what strict mode cannot say', () => {
    const closed = (properties: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ type: 'object', properties, additionalProperties: false, ...extra });
    const cannot = [
      closed({ meta: { type: 'object' } }), // a free-form map
      closed({ a: { oneOf: [{ type: 'string' }, { type: 'number' }] } }),
      closed({ a: { $ref: '#/$defs/x' } }, { $defs: { x: { type: 'string' } } }),
      closed({ a: {} }), // any value
      closed({}, { patternProperties: { '^x': { type: 'string' } } }),
      closed({ a: { anyOf: [{ type: 'object', properties: { b: { type: 'string' } }, additionalProperties: false }, { type: 'null' }] } }, { required: ['a'] }),
    ];
    for (const s of cannot) expect(strictParameters(s), JSON.stringify(s)).toBeNull();
  });

  it('is what toWireTools sends when asked, and nothing changes when not', () => {
    const tool: LocalToolSpec = { name: 'add_rows', description: 'Add rows', parameters: ADD_ROWS_CLOSED, readOnly: false, handler: async () => ({}) };
    const free: LocalToolSpec = { name: 'note', description: 'n', parameters: { type: 'object', properties: { meta: { type: 'object' } } }, readOnly: true, handler: async () => ({}) };
    const anyObject: McpTool = { wireName: 'crm__search', server: 'crm', tool: 'search', description: 's', parameters: { type: 'object' }, readOnly: true } as McpTool;
    const [strictOne, plain, remote] = toWireTools([tool, free], [anyObject], { strict: true }) as { function: Record<string, unknown> }[];
    expect(strictOne!.function.strict).toBe(true);
    expect(strictOne!.function.parameters).toEqual(strictParameters(ADD_ROWS_CLOSED));
    expect(plain!.function.strict).toBeUndefined();
    expect(plain!.function.parameters).toBe(free.parameters);
    // A connector's "any object" goes out exactly as it came in.
    expect(remote!.function.strict).toBeUndefined();
    expect(remote!.function.parameters).toEqual({ type: 'object' });
    const [off] = toWireTools([tool], []) as { function: Record<string, unknown> }[];
    expect(off!.function).toEqual({ name: 'add_rows', description: 'Add rows', parameters: ADD_ROWS_CLOSED });
  });
});

describe('dropStrictNulls', () => {
  it('takes out the nulls strict mode made the model write for fields it could leave out', () => {
    const sent = { table: 'Leads', rows: [{ name: 'A', email: null, score: null }], dedupe: null, mode: null };
    expect(dropStrictNulls(sent, ADD_ROWS_CLOSED)).toEqual({ table: 'Leads', rows: [{ name: 'A' }] });
  });

  it('keeps a null the tool allows, and a null for a required field (which then fails, as it should)', () => {
    const schema = { type: 'object', properties: { a: { type: ['string', 'null'] }, b: { type: 'string' } }, required: ['b'] };
    expect(dropStrictNulls({ a: null, b: null }, schema)).toEqual({ a: null, b: null });
    expect(argProblems(schema, { a: null, b: null })).toEqual(['b must be string']);
  });
});

/* ------------------------------------------------------------------ */
/* The gate                                                            */
/* ------------------------------------------------------------------ */

describe('ToolArgsGate', () => {
  it('repairs the usual damage, stores the clean JSON, and marks the call repaired', () => {
    const g = new ToolArgsGate();
    const calls = [
      call('a', 'add_rows', '```json\n{"table": "Leads", "rows": [{"name": "Acme"},],}\n```'),
      call('b', 'add_rows', '{"table": "Leads", "rows": [{"name": "Beta"}]'), // the last brace dropped
      call('c', 'add_rows', '"{\\"table\\": \\"Leads\\", \\"rows\\": [{\\"name\\": \\"Cee\\"}]}"'),
    ];
    g.take(calls, { hitLength: false, finished: true });
    expect(calls.map((c) => c.function.arguments)).toEqual([
      '{"table":"Leads","rows":[{"name":"Acme"}]}',
      '{"table":"Leads","rows":[{"name":"Beta"}]}',
      '{"table":"Leads","rows":[{"name":"Cee"}]}',
    ]);
    for (const c of calls) expect(g.check(c, ADD_ROWS)).toMatchObject({ ok: true, argCheck: 'repaired' });
  });

  it('does not close a tail the stream did not finish', () => {
    const g = new ToolArgsGate();
    const dropped = call('a', 'add_rows', '{"table": "Leads", "rows": [{"name": "Acme"}, {"name": "Beta"}]');
    g.take([dropped], { hitLength: false, finished: false });
    expect(dropped.function.arguments).toBe('{}');
    expect(g.check(dropped, ADD_ROWS)).toMatchObject({ ok: false, argCheck: 'invalid', stepError: expect.stringMatching(/length limit/) });
  });

  it('answers a schema mismatch with what was wrong, then a second one with stop', () => {
    const g = new ToolArgsGate();
    const first = g.check(call('a', 'add_rows', '{"rows": [{"name": "A"}]}'), ADD_ROWS);
    expect(first.ok).toBe(false);
    if (first.ok) return;
    expect(first.message).toMatch(/did not match the tool's parameters, so nothing ran/);
    expect(first.message).toMatch(/- "table" is required and was not sent/);
    expect(first.message).toMatch(/ask the person for it instead of guessing/);
    const second = g.check(call('b', 'add_rows', '{"rows": [{"name": "A"}]}'), ADD_ROWS);
    expect(!second.ok && second.message).toMatch(/still did not match.*\n[\s\S]*Do not send this call again the same way/);
  });

  it('marks the next good call to the same tool as a retry, once', () => {
    const g = new ToolArgsGate();
    g.check(call('a', 'add_rows', '{"table": 5, "rows": []}'), ADD_ROWS);
    expect(g.check(call('b', 'add_rows', '{"table": "Leads", "rows": [{"name": "A"}]}'), ADD_ROWS)).toMatchObject({ ok: true, argCheck: 'retried' });
    expect(g.check(call('c', 'add_rows', '{"table": "Leads", "rows": [{"name": "B"}]}'), ADD_ROWS)).toEqual({
      ok: true,
      args: { table: 'Leads', rows: [{ name: 'B' }] },
    });
  });

  it('drops strict-mode nulls only when the request was strict', () => {
    const g = new ToolArgsGate();
    const c = call('a', 'add_rows', '{"table": "Leads", "rows": [{"name": "A", "email": null, "score": null}], "dedupe": null, "mode": null}');
    expect(g.check(c, ADD_ROWS_CLOSED, { strict: true })).toEqual({ ok: true, args: { table: 'Leads', rows: [{ name: 'A' }] } });
    // Not strict: a null where the schema wants a boolean is the model's mistake, and is said so.
    expect(g.check(c, ADD_ROWS_CLOSED).ok).toBe(false);
    // A strict request, but this tool was sent as is (open), so nothing is read back.
    expect(g.check(c, ADD_ROWS, { strict: true }).ok).toBe(false);
  });

  it('keeps a null that clears a field: such a tool is never strict, so the null means what it says', () => {
    const update = {
      type: 'object',
      properties: { id: { type: 'string' }, due: { type: ['string', 'null'] }, title: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    };
    const g = new ToolArgsGate();
    expect(g.check(call('a', 'update_task', '{"id": "t1", "due": null}'), update, { strict: true })).toEqual({ ok: true, args: { id: 't1', due: null } });
  });

  it('leaves an unknown tool to the unknown-tool answer', () => {
    expect(new ToolArgsGate().check(call('a', 'nope', '{"x":1}'), undefined)).toEqual({ ok: true, args: { x: 1 } });
  });
});

/* ------------------------------------------------------------------ */
/* In the engines: a call that fails its schema never runs             */
/* ------------------------------------------------------------------ */

function sse(frames: unknown[]): Response {
  const text = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(new TextEncoder().encode(text), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
const USAGE = { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 }, model: 'm' };
const toolCall = (id: string, name: string, args: string) => ({ choices: [{ delta: { tool_calls: [{ index: 0, id, function: { name, arguments: args } }] } }] });
const STOP_TOOLS = { choices: [{ delta: {}, finish_reason: 'tool_calls' }] };
const say = (content: string) => ({ choices: [{ delta: { content }, finish_reason: 'stop' }] });

function addRows(ran: unknown[], readOnly: boolean, parameters: Record<string, unknown> = ADD_ROWS): LocalToolSpec {
  return { name: 'add_rows', description: 'Add rows to a table', parameters, readOnly, handler: async (a) => (ran.push(a), { ok: true }) };
}

const SPEC = (tools: LocalToolSpec[]): StartSessionSpec => ({ threadId: 'th', botId: 'b', systemPrompt: 's', model: 'm', mcpServers: [], localTools: tools });

function scripted(bodies: Record<string, unknown>[], rounds: Response[][]): typeof fetch {
  let i = 0;
  return async (url, init) => {
    if (String(url).includes('/models')) return new Response(JSON.stringify({ object: 'list', data: [] }), { status: 200 });
    bodies.push(JSON.parse(String(init?.body ?? '{}')));
    const r = rounds[Math.min(i, rounds.length - 1)]![0]!;
    i += 1;
    return r.clone();
  };
}

describe('the Gateway engine', () => {
  it('never runs, or asks anyone to approve, a call that fails its schema, and the retry runs', async () => {
    const ran: unknown[] = [];
    const bodies: Record<string, unknown>[] = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: scripted(bodies, [
        [sse([toolCall('c1', 'add_rows', '{"table": "Leads", "rows": [{"email": "a@b.co"}]}'), STOP_TOOLS, USAGE])],
        [sse([toolCall('c2', 'add_rows', '{"table": "Leads", "rows": [{"name": "Acme", "email": "a@b.co"}]}'), STOP_TOOLS, USAGE])],
        [sse([say('Added.'), USAGE])],
      ]),
    });
    const s = await rt.startSession(SPEC([addRows(ran, false)]));
    const events: RuntimeEvent[] = [];
    s.on((e) => {
      events.push(e);
      if (e.type === 'permission') s.decide(e.ask.requestId, { decision: 'approve_once' });
    });
    await s.send('add Acme');

    // Only the corrected call ran, and only it was put to the person.
    expect(ran).toEqual([{ table: 'Leads', rows: [{ name: 'Acme', email: 'a@b.co' }] }]);
    expect(events.filter((e) => e.type === 'permission')).toHaveLength(1);
    const starts = events.filter((e): e is Extract<RuntimeEvent, { type: 'tool_start' }> => e.type === 'tool_start');
    expect(starts.map((e) => e.argCheck)).toEqual(['invalid', 'retried']);
    const firstEnd = events.find((e) => e.type === 'tool_end');
    expect(firstEnd).toMatchObject({ ok: false, error: expect.stringMatching(/rows\[0\]: "name" is required/) });

    // What the model read for the bad call: exactly what to fix.
    const toolMsg = (bodies[1]!.messages as { role: string; content: string }[]).find((m) => m.role === 'tool');
    expect(toolMsg?.content).toMatch(/rows\[0\]: "name" is required and was not sent/);
    // The Gateway is not sent `strict`: it forwards tools to providers that may not take it.
    expect(JSON.stringify(bodies[0]!.tools)).not.toMatch(/"strict"/);
  });

  it('runs a fenced call once repaired, and hands the provider back the clean JSON', async () => {
    const ran: unknown[] = [];
    const bodies: Record<string, unknown>[] = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: scripted(bodies, [
        [sse([toolCall('c1', 'add_rows', '```json\n{"table": "Leads", "rows": [{"name": "Acme"},],}\n```'), STOP_TOOLS, USAGE])],
        [sse([say('Added.'), USAGE])],
      ]),
    });
    const s = await rt.startSession(SPEC([addRows(ran, true)]));
    const events: RuntimeEvent[] = [];
    s.on((e) => events.push(e));
    await s.send('add Acme');

    expect(ran).toEqual([{ table: 'Leads', rows: [{ name: 'Acme' }] }]);
    expect(events.find((e) => e.type === 'tool_start')).toMatchObject({ argCheck: 'repaired' });
    const assistant = (bodies[1]!.messages as { role: string; tool_calls?: WireToolCall[] }[]).find((m) => m.tool_calls);
    expect(assistant?.tool_calls?.[0]?.function.arguments).toBe('{"table":"Leads","rows":[{"name":"Acme"}]}');
  });
});

describe('bring your own key', () => {
  it('offers strict schemas to OpenAI itself, and reads its nulls back as "not given"', async () => {
    const ran: unknown[] = [];
    const bodies: Record<string, unknown>[] = [];
    const rt = createByokRuntime({
      apiKey: 'sk-test',
      vendor: 'openai',
      fetchImpl: scripted(bodies, [
        [sse([toolCall('c1', 'add_rows', '{"table":"Leads","rows":[{"name":"Acme","email":null,"score":null}],"dedupe":null,"mode":null}'), STOP_TOOLS, USAGE])],
        [sse([say('Added.'), USAGE])],
      ]),
    });
    const s = await rt.startSession(SPEC([addRows(ran, true, ADD_ROWS_CLOSED)]));
    await s.send('add Acme');

    const fn = (bodies[0]!.tools as { function: Record<string, unknown> }[])[0]!.function;
    expect(fn.strict).toBe(true);
    expect(fn.parameters).toEqual(strictParameters(ADD_ROWS_CLOSED));
    expect(ran).toEqual([{ table: 'Leads', rows: [{ name: 'Acme' }] }]);
  });

  it('sends an open tool to OpenAI as it is, and runs what the model sent', async () => {
    const ran: unknown[] = [];
    const bodies: Record<string, unknown>[] = [];
    const rt = createByokRuntime({
      apiKey: 'sk-test',
      vendor: 'openai',
      fetchImpl: scripted(bodies, [
        [sse([toolCall('c1', 'add_rows', '{"table":"Leads","rows":[{"name":"Acme","source":"web"}]}'), STOP_TOOLS, USAGE])],
        [sse([say('Added.'), USAGE])],
      ]),
    });
    const s = await rt.startSession(SPEC([addRows(ran, true)]));
    await s.send('add Acme');

    const fn = (bodies[0]!.tools as { function: Record<string, unknown> }[])[0]!.function;
    expect(fn.strict).toBeUndefined();
    expect(fn.parameters).toEqual(ADD_ROWS);
    // The extra cell the open row allowed reached the tool; strict would have made it impossible to send.
    expect(ran).toEqual([{ table: 'Leads', rows: [{ name: 'Acme', source: 'web' }] }]);
  });

  it('does not send strict to a host whose acceptance of it is unknown (a local server, OpenRouter)', async () => {
    const bodies: Record<string, unknown>[] = [];
    const rt = createByokRuntime({
      apiKey: 'sk-test',
      vendor: 'openai',
      baseUrl: 'http://127.0.0.1:8080',
      fetchImpl: scripted(bodies, [[sse([say('hi'), USAGE])]]),
    });
    const s = await rt.startSession(SPEC([addRows([], true)]));
    await s.send('hi');
    expect(JSON.stringify(bodies[0]!.tools)).not.toMatch(/"strict"/);
  });

  it('holds an Anthropic call to the schema too', async () => {
    const ran: unknown[] = [];
    let round = 0;
    const frames = (list: { type: string; [k: string]: unknown }[]) =>
      new Response(new TextEncoder().encode(list.map((f) => `event: ${f.type}\ndata: ${JSON.stringify(f)}\n\n`).join('')), { status: 200 });
    const rt = createByokRuntime({
      apiKey: 'sk-ant-test',
      vendor: 'anthropic',
      fetchImpl: async () => {
        round += 1;
        if (round > 1) {
          return frames([
            { type: 'message_start', message: { model: 'claude', usage: { input_tokens: 1, output_tokens: 0 } } },
            { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
            { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Which table?' } },
            { type: 'content_block_stop', index: 0 },
            { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } },
          ]);
        }
        return frames([
          { type: 'message_start', message: { model: 'claude', usage: { input_tokens: 1, output_tokens: 0 } } },
          { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'add_rows', input: {} } },
          { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"rows": [{"name": "Acme"}]}' } },
          { type: 'content_block_stop', index: 0 },
          { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 9 } },
        ]);
      },
    });
    const s = await rt.startSession(SPEC([addRows(ran, true)]));
    const events: RuntimeEvent[] = [];
    s.on((e) => events.push(e));
    await s.send('add Acme');
    expect(ran).toEqual([]);
    expect(events.find((e) => e.type === 'tool_end')).toMatchObject({ ok: false, error: expect.stringMatching(/"table" is required/) });
  });
});

describe('the Copilot engine', () => {
  it('answers a handler call that fails its schema with what was wrong, and never runs it', async () => {
    const { toSdkTools } = await import('./copilot.js');
    const ran: unknown[] = [];
    const [tool] = toSdkTools([addRows(ran, true)], new Map());
    const invoke = (args: unknown) => (tool as unknown as { handler: (a: unknown, i: { toolCallId: string }) => Promise<unknown> }).handler(args, { toolCallId: 't1' });
    expect(String(await invoke({ rows: [{ name: 'Acme' }] }))).toMatch(/"table" is required and was not sent/);
    expect(String(await invoke({ rows: [{ name: 'Acme' }] }))).toMatch(/still did not match/);
    expect(ran).toEqual([]);
    await invoke({ table: 'Leads', rows: [{ name: 'Acme' }] });
    expect(ran).toEqual([{ table: 'Leads', rows: [{ name: 'Acme' }] }]);
  });
});
