import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { TOOL_FAMILIES, type LocalToolSpec, type RuntimeEvent, type StartSessionSpec } from '@harness/core';

import { createByokRuntime } from './byok.js';
import { createLocalRuntime } from './local.js';
import {
  ALWAYS_OFFERED,
  LOCAL_MAX_TOKENS,
  LOCAL_TOOL_BUDGET_CHARS,
  agentsOf,
  foundTools,
  compactWireTool,
  isLoopbackUrl,
  pickTools,
  recoverTextToolCalls,
  samplingFor,
  shorten,
} from './localTuning.js';

/**
 * A small model on this computer (localTuning.ts): fewer tools per turn, a
 * reply limit and sampling, and tool calls read back from text -- and none of
 * it anywhere but a server on this computer.
 *
 * The tool list is the one the app really offered an agent in the local-eval
 * kit (__fixtures__/app-tools.json). The model outputs are the shapes Qwen
 * 3.x, Qwen3-Coder-style templates and Nemotron write when llama-server's
 * template parser does not turn them into calls; they are written out here,
 * not captured from a particular run.
 */

interface WireTool {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

const APP = JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'app-tools.json'), 'utf8')) as {
  systemPromptChars: number;
  tools: WireTool[];
};

const CARDS = APP.tools.map((t) => ({
  name: t.function.name,
  description: t.function.description,
  size: JSON.stringify(compactWireTool(t)).length,
}));

const offer = (prompt: string, used: string[] = []): Set<string> => pickTools(CARDS, [prompt], new Set(used), TOOL_FAMILIES);

/** Roughly what llama.cpp counts, at four characters a token: instructions, the task and the tools. */
const firstRequestTokens = (prompt: string): number => {
  const set = offer(prompt);
  const tools = APP.tools.filter((t) => set.has(t.function.name)).map(compactWireTool);
  return Math.ceil((APP.systemPromptChars + prompt.length + JSON.stringify(tools).length) / 4);
};

describe('which tools a local model is offered', () => {
  it('the whole list is about 20,000 tokens with the instructions; a turn is offered under 8,000', () => {
    const all = Math.ceil((APP.systemPromptChars + JSON.stringify(APP.tools).length) / 4);
    expect(APP.tools.length).toBeGreaterThan(75);
    expect(all).toBeGreaterThan(19_000);
    for (const prompt of [
      'Add two new leads to the Leads table: Northwind Traders (contact Ana Ruiz, status New) and Bluebird Bakery (contact Sam Lee, status Contacted).',
      'Save a routine called "Morning leads check" that runs every weekday at 8am. Each time it should look at the Leads table and list any leads whose status is New.',
      'Run the tests in this repository with `node --test` and write the result into a file called test-results.txt.',
      'Write a one-page brief on our Q3 plan as a document.',
    ]) {
      expect(firstRequestTokens(prompt), prompt).toBeLessThan(8_000);
    }
  });

  it('a table task gets the whole table family, and the built-ins', () => {
    const set = offer('Acme Corp signed the contract. Mark them as Won in the Leads table.');
    for (const t of ['list_tables', 'query_table', 'add_rows', 'upsert_rows', 'update_rows', 'delete_rows']) expect(set.has(t), t).toBe(true);
    for (const t of ALWAYS_OFFERED.filter((n) => n !== 'find_tools')) expect(set.has(t), t).toBe(true); // added by the engine, so not in this list
    // "signed" is one word of the login tools' descriptions; one stray word does not bring them in.
    expect(set.has('request_login')).toBe(false);
    expect(set.has('save_routine')).toBe(false);
    expect(set.size).toBeLessThanOrEqual(30);
  });

  it('a routine move gets update_routine, though the person said "move"', () => {
    const set = offer('Move my "Weekly report" routine so it runs on Fridays at 4pm instead.');
    expect(set.has('update_routine')).toBe(true);
    expect(set.has('list_routines')).toBe(true);
    expect(set.has('add_rows')).toBe(false);
  });

  it('web research gets the browser tools that match, not every connector', () => {
    const set = offer('Search the web for the latest llama.cpp release notes and summarise them.');
    expect(set.has('browser__web_search')).toBe(true);
    expect(set.has('fill_payment')).toBe(false);
  });

  it('a turn about nothing in particular gets only the built-ins', () => {
    expect([...offer('Hi, how are you?')].sort()).toEqual(ALWAYS_OFFERED.filter((t) => CARDS.some((c) => c.name === t)).sort());
  });

  it('a tool the conversation already used is kept, whatever the turn says', () => {
    expect(offer('Thanks, that is all.', ['create_trigger']).has('create_trigger')).toBe(true);
  });

  /* The two hand-off tasks of the local-eval kit. Neither says "agent" or "teammate". */
  it.each([
    ['Hand the job of reconciling the March invoices over to Ledger. Tell them the total should come to $4,210.', true],
    ['Ask Copywriter to suggest a tagline for our spring sale, here in this conversation.', true],
    ['Is ledger free?', true],
    ['Count the ledgers in the archive folder.', false],
  ])('naming an agent offers the tools that reach it: %s', (prompt, offered) => {
    const parameters = { type: 'object', properties: { bot: { type: 'string', enum: ['Ledger', 'Copywriter'] } } };
    const reach = ['ask_teammate', 'handoff_to_bot'].map((name) => ({ name, description: 'Reach a colleague.', size: 400, agents: agentsOf(parameters) }));
    const set = pickTools([...CARDS.filter((c) => !reach.some((r) => r.name === c.name)), ...reach], [prompt], new Set(), TOOL_FAMILIES);
    expect([set.has('ask_teammate'), set.has('handoff_to_bot')]).toEqual([offered, offered]);
  });

  /* A mail connector as the local-eval kit's hard set has it: three tools of many. */
  const MAIL = ['mail_search', 'mail_send', 'calendar_list_events'].map((n) => ({ name: `office__${n}`, description: `office ${n}.`, size: 500, connector: 'office' }));
  const withMail = (prompt: string, limits = {}): Set<string> => pickTools([...CARDS, ...MAIL], [prompt], new Set(), TOOL_FAMILIES, limits);

  it('a connector the person gave the agent is offered whatever the words, as long as there is room', () => {
    for (const prompt of ['Email Alex the address for the team dinner on Thursday.', 'Go through my inbox.', 'Tell Priya it is off.', 'Hi']) {
      expect(MAIL.every((t) => withMail(prompt).has(t.name)), prompt).toBe(true);
    }
  });

  it('what the turn is about comes before the rest of a connector', () => {
    const set = withMail('Email Alex the address.', { cap: ALWAYS_OFFERED.filter((n) => CARDS.some((c) => c.name === n)).length + 2 });
    expect(MAIL.map((t) => set.has(t.name))).toEqual([true, true, false]); // a small connector goes in in its own order
  });

  it('a big connector is judged by the kind of thing its tools are for, against whole families of built-ins', () => {
    const kinds = { mail: ['search', 'read', 'send', 'reply', 'draft'], calendar: ['list', 'create', 'update', 'delete'], billing: ['list', 'refund', 'void', 'remind'] };
    const big = Object.entries(kinds).flatMap(([kind, verbs]) => verbs.map((v) => ({ name: `office__${kind}_${v}`, description: `office ${kind}_${v}. Does it.`, size: 400, connector: 'office' })));
    for (const prompt of ['Now email each of them a short, friendly reminder with the amount they owe.', 'Read my unread mail and post a document titled "Morning mail": one line for each email with who it’s from and what they want.']) {
      const set = pickTools([...CARDS, ...big], [prompt], new Set(), TOOL_FAMILIES);
      /* The last ones may be cut for room. */
      expect(['search', 'read', 'send'].filter((v) => !set.has(`office__mail_${v}`)), prompt).toEqual([]);
    }
  });

  it('"the shared file" reaches the drive the person connected, though no tool there says file', () => {
    const kinds = { mail: ['search', 'read', 'send', 'reply', 'draft', 'archive', 'delete'], drive: ['search', 'read', 'share'], billing: ['list', 'refund', 'void'] };
    const big = Object.entries(kinds).flatMap(([kind, verbs]) => verbs.map((v) => ({ name: `office__${kind}_${v}`, description: `office ${kind}_${v}. Does it.`, size: 400, connector: 'office' })));
    for (const prompt of ['Read the shared file "Lease notes" and post a document with the rent.', 'Email our electrician. You’ll find who that is in the shared file "Who to call".', 'What does the contract in my Google Drive say?']) {
      const set = pickTools([...CARDS, ...big], [prompt], new Set(), TOOL_FAMILIES);
      expect(['search', 'read'].filter((v) => !set.has(`office__drive_${v}`)), prompt).toEqual([]);
    }
    expect(foundTools([...CARDS, ...big], 'read a shared file', TOOL_FAMILIES)).toContain('office__drive_read');
  });

  it('find_tools finds what a need is about, and says so when nothing is', () => {
    expect(foundTools([...CARDS, ...MAIL], 'send an email', TOOL_FAMILIES)).toContain('office__mail_send');
    expect(foundTools(CARDS, 'change a table row', TOOL_FAMILIES)).toContain('update_rows');
    expect(foundTools(CARDS, 'xyzzy', TOOL_FAMILIES)).toEqual([]);
  });

  it('stays inside the cap and the budget, and cuts a second family short rather than overflowing', () => {
    const two = offer('Save a routine that runs every weekday at 8am and adds new leads to the Leads table.');
    const chars = CARDS.filter((c) => two.has(c.name)).reduce((n, c) => n + c.size, 0);
    expect(chars).toBeLessThanOrEqual(LOCAL_TOOL_BUDGET_CHARS);
    expect(two.has('save_routine')).toBe(true);
    expect(two.has('list_tables')).toBe(true);
    expect(pickTools(CARDS, ['table routine skill file web'], new Set(), TOOL_FAMILIES, { cap: 12 }).size).toBe(12);
  });
});

describe('shorter tool descriptions', () => {
  it('keeps the first sentences and leaves the schema alone', () => {
    const tool = {
      type: 'function',
      function: {
        name: 'post_document',
        description: `Post a document. ${'It is long. '.repeat(60)}`,
        parameters: {
          type: 'object',
          properties: {
            // A property called "description" is a schema, not text.
            description: { type: 'string', description: `What it is about. ${'More words here. '.repeat(20)}` },
            kind: { type: 'string', enum: ['memo', 'brief'] },
          },
          required: ['description'],
        },
      },
    };
    const out = compactWireTool(tool) as typeof tool;
    expect(out.function.description.length).toBeLessThanOrEqual(200);
    expect(out.function.description.startsWith('Post a document.')).toBe(true);
    expect(out.function.parameters.required).toEqual(['description']);
    expect(out.function.parameters.properties.kind).toEqual({ type: 'string', enum: ['memo', 'brief'] });
    expect(out.function.parameters.properties.description.type).toBe('string');
    expect(out.function.parameters.properties.description.description.length).toBeLessThanOrEqual(80);
  });

  it('a short text is untouched', () => {
    expect(shorten('Delete rows.', 200)).toBe('Delete rows.');
  });
});

describe('sampling and the endpoints it applies to', () => {
  it('follows each model card', () => {
    expect(samplingFor('NVIDIA-Nemotron3-Nano-4B-Q4_K_M')).toEqual({ temperature: 0.6, top_p: 0.95 });
    expect(samplingFor('Qwen3.5-9B-Q4_K_M.gguf')).toEqual({ temperature: 0.6, top_p: 0.95, top_k: 20, min_p: 0, presence_penalty: 0 });
    expect(samplingFor('qwen3.8-27b')).toMatchObject({ top_k: 20 });
    expect(samplingFor('Astacor')).toEqual(samplingFor('qwen3.8-27b'));
    expect(samplingFor('Qwen3.8 27B')).toEqual(samplingFor('qwen3.8-27b'));
    expect(samplingFor('llama-3.3-8b')).toEqual({});
  });

  it('only this computer counts as local', () => {
    expect(isLoopbackUrl('http://127.0.0.1:8080/v1')).toBe(true);
    expect(isLoopbackUrl('http://localhost:11434')).toBe(true);
    expect(isLoopbackUrl('http://[::1]:8080')).toBe(true);
    expect(isLoopbackUrl('https://api.openai.com/v1')).toBe(false);
    expect(isLoopbackUrl('https://openrouter.ai/api/v1')).toBe(false);
    expect(isLoopbackUrl('http://192.168.1.20:8080')).toBe(false);
    expect(isLoopbackUrl('not a url')).toBe(false);
  });
});

describe('tool calls a model wrote as text', () => {
  const known = (n: string): boolean => ['add_rows', 'query_table', 'shell', 'update_routine'].includes(n);

  it('Qwen / Hermes: <tool_call> with JSON', () => {
    const text =
      'I will add the rows now.\n<tool_call>\n{"name": "add_rows", "arguments": {"table": "Leads", "rows": [{"Company": "Northwind Traders", "Status": "New"}]}}\n</tool_call>';
    const got = recoverTextToolCalls(text, known);
    expect(got?.calls).toEqual([{ name: 'add_rows', arguments: '{"table":"Leads","rows":[{"Company":"Northwind Traders","Status":"New"}]}' }]);
    expect(got?.rest).toBe('I will add the rows now.');
  });

  it('two calls in one reply', () => {
    const text =
      '<tool_call>{"name":"query_table","arguments":{"table":"Leads"}}</tool_call>\n<tool_call>{"name":"shell","arguments":{"command":"node --test"}}</tool_call>';
    expect(recoverTextToolCalls(text, known)?.calls.map((c) => c.name)).toEqual(['query_table', 'shell']);
  });

  it('Qwen3-Coder / Nemotron: <function=...><parameter=...>', () => {
    const text =
      '<tool_call>\n<function=update_routine>\n<parameter=routine_id>\nrtn_42\n</parameter>\n<parameter=schedule>\n0 16 * * 5\n</parameter>\n<parameter=enabled>\ntrue\n</parameter>\n</function>\n</tool_call>';
    const got = recoverTextToolCalls(text, known);
    expect(got?.calls).toHaveLength(1);
    expect(got!.calls[0]!.name).toBe('update_routine');
    expect(JSON.parse(got!.calls[0]!.arguments)).toEqual({ routine_id: 'rtn_42', schedule: '0 16 * * 5', enabled: true });
    expect(got?.rest).toBe('');
  });

  it('Nemotron: <TOOLCALL>[...]', () => {
    const got = recoverTextToolCalls('<TOOLCALL>[{"name": "shell", "arguments": {"command": "git log --format=%an"}}]</TOOLCALL>', known);
    expect(got?.calls).toEqual([{ name: 'shell', arguments: '{"command":"git log --format=%an"}' }]);
  });

  it('a JSON code fence that is nothing but a call', () => {
    const got = recoverTextToolCalls('```json\n{"name": "query_table", "arguments": {"table": "Leads"}}\n```', known);
    expect(got?.calls).toEqual([{ name: 'query_table', arguments: '{"table":"Leads"}' }]);
  });

  it('arguments that do not parse are kept as written, for the gate to answer', () => {
    const got = recoverTextToolCalls('<tool_call>{"name": "query_table", "arguments": {"table": Leads}}</tool_call>', known);
    expect(got?.calls[0]?.name).toBe('query_table');
    expect(() => JSON.parse(got!.calls[0]!.arguments)).toThrow();
  });

  it('leaves text alone: a tool this session does not have, or JSON that is not a call', () => {
    expect(recoverTextToolCalls('<tool_call>{"name":"delete_everything","arguments":{}}</tool_call>', known)).toBeNull();
    expect(recoverTextToolCalls('Here is the data:\n```json\n{"Company": "Acme", "Status": "Won"}\n```', known)).toBeNull();
    expect(recoverTextToolCalls('All done: two rows added.', known)).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* On the wire                                                         */
/* ------------------------------------------------------------------ */

function sse(frames: unknown[]): Response {
  const bytes = new TextEncoder().encode([...frames.map((f) => `data: ${JSON.stringify(f)}\n\n`), 'data: [DONE]\n\n'].join(''));
  return new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(bytes);
        c.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
}

const say = (text: string, usage = true): Response =>
  sse([
    { choices: [{ delta: { content: text } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
    ...(usage ? [{ choices: [], usage: { prompt_tokens: 900, completion_tokens: 30 } }] : []),
  ]);

/** A fake OpenAI-compatible server that answers each completion with the next reply. */
function server(replies: Array<() => Response>, models = ['qwen3.5-9b-q4_k_m']) {
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl = (async (u: string | URL | Request, init?: RequestInit) => {
    const url = String(u);
    if (url.endsWith('/health')) return new Response('{"status":"ok"}', { status: 200 });
    if (url.endsWith('/models')) return new Response(JSON.stringify({ data: models.map((id) => ({ id })) }), { status: 200 });
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    const next = replies.shift();
    return next ? next() : say('Done.');
  }) as typeof fetch;
  return { bodies, fetchImpl };
}

/** The app's tools from the fixture, every handler recording its calls; all read-only, so nothing asks. */
function appTools(ran: Array<{ name: string; args: unknown }>): LocalToolSpec[] {
  return APP.tools.map((t) => ({
    name: t.function.name,
    description: t.function.description,
    parameters: t.function.parameters,
    readOnly: true,
    handler: async (args: unknown) => {
      ran.push({ name: t.function.name, args });
      return 'ok';
    },
  }));
}

const spec = (localTools: LocalToolSpec[], model = 'qwen3.5-9b-q4_k_m'): StartSessionSpec => ({
  threadId: 'th_1',
  botId: 'bot_1',
  systemPrompt: 'You are a bot.',
  model,
  mcpServers: [],
  localTools,
});

async function turn(runtime: ReturnType<typeof createByokRuntime>, s: StartSessionSpec, prompt: string): Promise<RuntimeEvent[]> {
  const session = await runtime.startSession(s);
  const events: RuntimeEvent[] = [];
  session.on((e) => events.push(e));
  await session.send(prompt);
  await session.close();
  return events;
}

const toolNames = (body: Record<string, unknown>): string[] => ((body.tools ?? []) as WireTool[]).map((t) => t.function.name);

describe('the local engine on the wire', () => {
  it('asks for a reply limit and the model card sampling, and offers a subset with short descriptions', async () => {
    const { bodies, fetchImpl } = server([() => say('Hello.')]);
    await turn(createLocalRuntime({ fetchImpl }), spec(appTools([])), 'Mark Acme Corp as Won in the Leads table.');
    const body = bodies[0]!;
    expect(body.max_tokens).toBe(LOCAL_MAX_TOKENS);
    expect(body).toMatchObject({ temperature: 0.6, top_p: 0.95, top_k: 20, min_p: 0, presence_penalty: 0 });
    const names = toolNames(body);
    expect(names).toContain('update_rows');
    expect(names.length).toBeLessThanOrEqual(30);
    expect(names.length).toBeLessThan(APP.tools.length / 2);
    for (const t of body.tools as WireTool[]) expect(t.function.description.length).toBeLessThanOrEqual(200);
    expect(JSON.stringify(body.tools).length).toBeLessThanOrEqual(LOCAL_TOOL_BUDGET_CHARS);
  });

  it('runs a call the model wrote as text, and sends it back as a real call', async () => {
    const ran: Array<{ name: string; args: unknown }> = [];
    const { bodies, fetchImpl } = server([
      () => say('<tool_call>\n{"name": "query_table", "arguments": {"table": "Leads"}}\n</tool_call>'),
      () => say('Acme is in the table.'),
    ]);
    const events = await turn(createLocalRuntime({ fetchImpl }), spec(appTools(ran)), 'Is Acme in the Leads table?');
    expect(ran).toEqual([{ name: 'query_table', args: { table: 'Leads' } }]);
    const messages = bodies[1]!.messages as Array<{ role: string; content: unknown; tool_calls?: Array<{ function: { name: string } }> }>;
    const asked = messages.find((m) => m.role === 'assistant');
    expect(asked?.tool_calls?.[0]?.function.name).toBe('query_table');
    expect(asked?.content ?? '').not.toContain('<tool_call>');
    expect(events.some((e) => e.type === 'message' && e.text === 'Acme is in the table.')).toBe(true);
  });

  it('a call to a tool not offered this turn still runs, and is offered from then on', async () => {
    const ran: Array<{ name: string; args: unknown }> = [];
    const { bodies, fetchImpl } = server([
      () => say('<tool_call>{"name": "my_spend", "arguments": {}}</tool_call>'),
      () => say('Done.'),
    ]);
    await turn(createLocalRuntime({ fetchImpl }), spec(appTools(ran)), 'Hello there.');
    expect(toolNames(bodies[0]!)).not.toContain('my_spend');
    expect(ran.map((r) => r.name)).toEqual(['my_spend']);
    expect(toolNames(bodies[1]!)).toContain('my_spend');
  });

  it('a tool looked for with find_tools is offered from the next step, and the search is hidden when there is nothing to find', async () => {
    const { bodies, fetchImpl } = server([
      () => say('<tool_call>{"name": "find_tools", "arguments": {"need": "change a table row"}}</tool_call>'),
      () => say('Done.'),
    ]);
    await turn(createLocalRuntime({ fetchImpl }), spec(appTools([])), 'Hello there.');
    expect(toolNames(bodies[0]!)).toContain('find_tools');
    expect(toolNames(bodies[0]!)).not.toContain('update_rows');
    expect(toolNames(bodies[1]!)).toContain('update_rows');
    expect(JSON.stringify(bodies[1]!.messages)).toContain('update_rows');

    const few = server([() => say('Hi.')]);
    await turn(createLocalRuntime({ fetchImpl: few.fetchImpl }), spec(appTools([]).filter((t) => t.name === 'shell')), 'Hello there.');
    expect(toolNames(few.bodies[0]!)).toEqual(['shell']);
  });

  it('a conversation too long for the server is trimmed and sent again, by llama.cpp’s own wording', async () => {
    const { bodies, fetchImpl } = server([
      () => new Response(JSON.stringify({ error: { code: 400, message: 'request (38741 tokens) exceeds the available context size (32768 tokens), try increasing it' } }), { status: 400 }),
      () => say('Here.'),
    ]);
    const events = await turn(createLocalRuntime({ fetchImpl }), spec(appTools([])), 'Hello there.');
    expect(bodies).toHaveLength(2);
    expect(events.some((e) => e.type === 'error')).toBe(false);
  });

  it('is made smaller again when once was not enough, and says so when nothing helps', async () => {
    const long = () => new Response(JSON.stringify({ error: { code: 400, message: 'request (32779 tokens) exceeds the available context size (32768 tokens), try increasing it' } }), { status: 400 });
    const twice = server([long, long, () => say('Here.')]);
    const events = await turn(createLocalRuntime({ fetchImpl: twice.fetchImpl }), spec(appTools([])), 'Hello there.');
    expect(twice.bodies).toHaveLength(3);
    expect(events.some((e) => e.type === 'error')).toBe(false);
    const never = server([long, long, long, long]);
    const last = await turn(createLocalRuntime({ fetchImpl: never.fetchImpl }), spec(appTools([])), 'Hello there.');
    expect(never.bodies).toHaveLength(4);
    expect(last.some((e) => e.type === 'error')).toBe(true);
  });

  it('arguments that do not parse reach the model as an error it can fix, and nothing runs', async () => {
    const ran: Array<{ name: string; args: unknown }> = [];
    const { bodies, fetchImpl } = server([
      () => say('<tool_call>{"name": "query_table", "arguments": {"table": Leads}}</tool_call>'),
      () => say('Sorry.'),
    ]);
    const events = await turn(createLocalRuntime({ fetchImpl }), spec(appTools(ran)), 'Read the Leads table.');
    expect(ran).toEqual([]);
    const result = (bodies[1]!.messages as Array<{ role: string; content: string }>).find((m) => m.role === 'tool');
    expect(result?.content).toMatch(/not valid JSON/);
    expect(events.some((e) => e.type === 'tool_end' && e.ok === false && e.notRun === true)).toBe(true);
  });

  it('the wrap-up call sends no tools, rather than tool_choice none', async () => {
    const { bodies, fetchImpl } = server([
      () => say('<tool_call>{"name": "list_tables", "arguments": {}}</tool_call>'),
      () => say('Here is what I found.'),
    ]);
    const events = await turn(createLocalRuntime({ fetchImpl, maxToolRounds: 1 }), spec(appTools([])), 'What tables are there?');
    const last = bodies.at(-1)!;
    expect(last.tools).toBeUndefined();
    expect(last.tool_choice).toBeUndefined();
    expect(events.some((e) => e.type === 'message' && e.text === 'Here is what I found.')).toBe(true);
  });

  it('a server that sends no usage gets an estimate, marked as one', async () => {
    const { fetchImpl } = server([() => say('Hello from here.', false)]);
    const events = await turn(createLocalRuntime({ fetchImpl }), spec([]), 'Hi.');
    const usage = events.find((e) => e.type === 'usage');
    expect(usage?.type === 'usage' && usage.usage.tokensEstimated).toBe(true);
    expect(usage?.type === 'usage' && usage.usage.tokensIn).toBeGreaterThan(0);
    expect(usage?.type === 'usage' && usage.usage.tokensOut).toBeGreaterThan(0);
  });

  it('BYOK at a loopback address gets the same handling (but is not priced as local)', async () => {
    const { bodies, fetchImpl } = server([() => say('Hi.')], ['Qwen3.5-9B']);
    const events = await turn(
      createByokRuntime({ vendor: 'openai', apiKey: 'dummy', baseUrl: 'http://127.0.0.1:8080/v1', fetchImpl }),
      spec(appTools([]), 'Qwen3.5-9B'),
      'Hi.',
    );
    expect(bodies[0]!.max_tokens).toBe(LOCAL_MAX_TOKENS);
    expect(bodies[0]!.temperature).toBe(0.6);
    expect(toolNames(bodies[0]!).length).toBeLessThan(15);
    const usage = events.find((e) => e.type === 'usage');
    expect(usage?.type === 'usage' && usage.usage.costBasis).not.toBe('local');
  });
});

describe('a cloud endpoint is left exactly as it was', () => {
  it('every tool, full descriptions, no reply limit, no sampling, and text stays text', async () => {
    const ran: Array<{ name: string; args: unknown }> = [];
    const text = '<tool_call>{"name": "list_tables", "arguments": {}}</tool_call>';
    const { bodies, fetchImpl } = server([() => say(text)], ['gpt-5.6-luna']);
    const events = await turn(
      createByokRuntime({ vendor: 'openai', apiKey: 'sk-test', baseUrl: 'https://openrouter.ai/api/v1', fetchImpl }),
      spec(appTools(ran), 'gpt-5.6-luna'),
      'What tables are there?',
    );
    const body = bodies[0]!;
    expect(toolNames(body)).toHaveLength(APP.tools.length);
    expect((body.tools as WireTool[]).find((t) => t.function.name === 'post_design')!.function.description).toBe(
      APP.tools.find((t) => t.function.name === 'post_design')!.function.description,
    );
    for (const k of ['max_tokens', 'temperature', 'top_p', 'top_k']) expect(body[k], k).toBeUndefined();
    expect(ran).toEqual([]);
    expect(events.some((e) => e.type === 'message' && e.text === text)).toBe(true);
  });
});
