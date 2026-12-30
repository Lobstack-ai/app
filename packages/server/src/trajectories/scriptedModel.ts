/**
 * A model that follows a script, behind the real BYOK engine.
 *
 * `createByokRuntime({ vendor: 'openai', fetchImpl })` runs the app's own tool
 * loop -- argument repair and the schema gate (toolArgs.ts), the approval ask,
 * connectors over MCP, the three-strikes guard (wire.ts TurnWatch), the wrap-up
 * call -- against whatever `fetch` it is handed. This is that `fetch`: each
 * model call is answered by the script, from what the request actually carried
 * (the transcript so far, the tools offered), so a scenario can say "look the
 * customer up, then send" and let the loop do the rest.
 *
 * Nothing leaves the process. No key is read: the engine is given a fake one.
 */
import { NS, createByokRuntime } from '@harness/runtime';
import type { AgentRuntime } from '@harness/core';

/** One tool call as the model writes it: `args` is encoded for you, `raw` is sent as is. */
export interface ScriptedCall {
  name: string;
  args?: unknown;
  /** The arguments string exactly as the model streamed it: broken JSON, a fence, anything. */
  raw?: string;
}

/** What the model does on one call. */
export type Step =
  | { kind: 'text'; text: string }
  | { kind: 'calls'; calls: ScriptedCall[]; text?: string; finish?: 'tool_calls' | 'length' | null }
  /** The SSE body, byte for byte: for frames no well-behaved provider sends. */
  | { kind: 'raw'; body: string }
  /** The provider refuses the request, as a 400 for a prompt over its context window does. */
  | { kind: 'refuse'; status: number; body: string }
  /** The body ends after `at` bytes of `step`: no finish reason, no [DONE]. */
  | { kind: 'cut'; step: Step; at: number }
  /** The connection fails after `at` bytes of `step`. */
  | { kind: 'drop'; step: Step; at: number; message: string };

export const say = (text: string): Step => ({ kind: 'text', text });
export const call = (name: string, args: unknown = {}): Step => ({ kind: 'calls', calls: [{ name, args }] });
export const calls = (...list: ScriptedCall[]): Step => ({ kind: 'calls', calls: list });
/** A connector tool's wire name, `server__tool`. */
export const mcp = (server: string, tool: string): string => `${server}${NS}${tool}`;

interface WireMessage {
  role: string;
  content?: unknown;
  tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
  tool_call_id?: string;
}

/** What one model call carried, for the script to read. */
export interface ModelCall {
  /** 1 for the first model call of the session. */
  n: number;
  /** The last person (user) message's text. */
  prompt: string;
  messages: WireMessage[];
  /** Names of the tools offered on this call. */
  tools: string[];
  /** Whether tools may be called (false on the wrap-up call). */
  toolsAllowed: boolean;
  /** Size of the request body, in bytes. */
  bytes: number;
  /** Tool results since the last user message, newest last. */
  results: Array<{ name: string; content: string }>;
  /** The newest tool result, if any. */
  last: { name: string; content: string } | undefined;
}

export type Script = (c: ModelCall) => Step;

export interface ScriptedModel {
  runtime: AgentRuntime;
  /** Every model call the engine made, in order. */
  seen: ModelCall[];
}

function frame(value: unknown): string {
  return `data: ${JSON.stringify(value)}\n\n`;
}

const MODEL = 'gpt-5.4';

/* Call ids from a counter, not a clock or Math.random: a rerun streams the same bytes. */
let callIds = 0;

/** The SSE body for a step, as a well-behaved Chat Completions host streams it. */
export function sseFor(step: Step, promptTokens: number): string {
  const usage = frame({ choices: [], usage: { prompt_tokens: promptTokens, completion_tokens: 20 }, model: MODEL });
  if (step.kind === 'text') {
    /* In small pieces, so the reader is held to joining them. */
    const pieces = step.text.match(/[\s\S]{1,7}/g) ?? [''];
    return (
      pieces.map((p) => frame({ choices: [{ delta: { content: p } }] })).join('') +
      frame({ choices: [{ delta: {}, finish_reason: 'stop' }] }) +
      usage +
      'data: [DONE]\n\n'
    );
  }
  if (step.kind === 'calls') {
    let out = step.text ? frame({ choices: [{ delta: { content: step.text } }] }) : '';
    step.calls.forEach((c, index) => {
      const args = c.raw ?? JSON.stringify(c.args ?? {});
      callIds += 1;
      const id = `call_${callIds}`;
      out += frame({ choices: [{ delta: { tool_calls: [{ index, id, type: 'function', function: { name: c.name, arguments: '' } }] } }] });
      for (const piece of args.match(/[\s\S]{1,11}/g) ?? []) {
        out += frame({ choices: [{ delta: { tool_calls: [{ index, function: { arguments: piece } }] } }] });
      }
    });
    const finish = step.finish === undefined ? 'tool_calls' : step.finish;
    if (finish) out += frame({ choices: [{ delta: {}, finish_reason: finish }] });
    return `${out}${usage}data: [DONE]\n\n`;
  }
  if (step.kind === 'raw') return step.body;
  if (step.kind === 'cut' || step.kind === 'drop') return sseFor(step.step, promptTokens);
  return '';
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p === 'object' && p && 'text' in p ? String((p as { text: unknown }).text) : '')).join('');
  return '';
}

function read(n: number, body: string): ModelCall {
  const parsed = JSON.parse(body) as { messages?: WireMessage[]; tools?: Array<{ function?: { name?: string } }>; tool_choice?: unknown };
  const messages = parsed.messages ?? [];
  const lastUser = messages.map((m) => m.role).lastIndexOf('user');
  const names = new Map<string, string>();
  for (const m of messages) for (const tc of m.tool_calls ?? []) names.set(tc.id, tc.function.name);
  const results = messages
    .slice(lastUser + 1)
    .filter((m) => m.role === 'tool')
    .map((m) => ({ name: names.get(m.tool_call_id ?? '') ?? '?', content: textOf(m.content) }));
  return {
    n,
    /* Without the clock line every turn ends with (basicTools.ts `nowLine`): a script answers what was asked. */
    prompt: lastUser >= 0 ? textOf(messages[lastUser]!.content).replace(/\n\n_\(This computer's clock: [^\n]*\)_$/, '') : '',
    messages,
    tools: (parsed.tools ?? []).map((t) => t.function?.name ?? ''),
    toolsAllowed: parsed.tool_choice !== 'none',
    bytes: Buffer.byteLength(body),
    results,
    last: results.at(-1),
  };
}

/** A body that ends (or fails) after `at` bytes. */
function partial(text: string, at: number, fail?: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text).slice(0, at);
  return new ReadableStream({
    start(controller) {
      /* Two chunks, so the cut lands inside the reader's own loop. */
      const mid = Math.floor(bytes.length / 2);
      controller.enqueue(bytes.slice(0, mid));
      controller.enqueue(bytes.slice(mid));
      if (fail) controller.error(new Error(fail));
      else controller.close();
    },
  });
}

/**
 * The BYOK engine, on a model that follows `script`.
 *
 * A script that throws is a bug in the test, and fails it loudly: the error
 * becomes the request's own failure and the run ends with it.
 */
export function scriptedModel(script: Script): ScriptedModel {
  const seen: ModelCall[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url instanceof Request ? url.url : url);
    if (href.includes('/models')) {
      return new Response(JSON.stringify({ object: 'list', data: [{ id: MODEL }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    const body = typeof init?.body === 'string' ? init.body : '';
    const c = read(seen.length + 1, body);
    seen.push(c);
    const step = script(c);
    if (step.kind === 'refuse') {
      return new Response(step.body, { status: step.status, headers: { 'content-type': 'application/json' } });
    }
    const text = sseFor(step, Math.ceil(c.bytes / 4));
    const stream =
      step.kind === 'cut' ? partial(text, step.at) : step.kind === 'drop' ? partial(text, step.at, step.message) : partial(text, Number.MAX_SAFE_INTEGER);
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
  return {
    runtime: createByokRuntime({ apiKey: 'sk-test-not-a-key', vendor: 'openai', fetchImpl }),
    seen,
  };
}
