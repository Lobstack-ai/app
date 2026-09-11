/**
 * The Lobstack Gateway adapter.
 *
 * One OpenAI-compatible HTTP endpoint behind `AgentRuntime`, and nothing
 * OpenAI-shaped leaves this file: `runtime.ts` says no vendor type may cross
 * that line, and a `tool_calls` array is exactly the kind of thing it meant.
 *
 * No SDK. `fetch` and a hand-written SSE reader, for the same reason the
 * lobstack CLI has no dependencies: the interesting failures here are all in
 * the reading, and a library that hides them hides the bugs with them.
 *
 * Three things are load-bearing and each cost somebody a month.
 *
 *  1. **The stream does not end at `finish_reason: "stop"`.** The receipt --
 *     what the call cost, which model actually served it, what it saved --
 *     rides in a frame *after* that one, and only when
 *     `stream_options.include_usage` was sent. A reader that stops at the
 *     first terminal-looking choice streams beautifully and meters nothing.
 *     `copilot.ts` gets the analogous case right: it settles the turn on
 *     `session.idle`, not on the first `assistant.message`.
 *
 *  2. **A redirect drops the key.** RFC 9110 requires every client to strip
 *     `Authorization` when a redirect changes host, and the apex 307s to www --
 *     so a good key answered "missing credentials" for three months. Hence
 *     `redirect: 'manual'`, a loud failure on any 3xx, and a default base URL
 *     on `www`.
 *
 *  3. **The Gateway is stateless, so this adapter owns the conversation.**
 *     Copilot keeps sessions on its own servers and `resumeSession` is a call.
 *     Here there is nothing to reattach to: the message history, and any tool
 *     call suspended on an approval, are written to disk and replayed. That is
 *     the P0 case -- a thread interrupted by an approval finishing after the
 *     process restarts -- and it is the whole cost of this engine.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  DELEGATED_MODEL,
  MODEL_CATALOG,
  findModel,
  newId,
  type AgentRuntime,
  type AuthStatus,
  type BaselineReason,
  type LocalToolSpec,
  type ModelDescriptor,
  type PermissionAsk,
  type PermissionDecision,
  type RuntimeEvent,
  type RuntimeEventHandler,
  type RuntimeSession,
  type StartSessionSpec,
  type UsageDelta,
} from '@harness/core';

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

/** The host that answers without a redirect. See the note at the top. */
export const DEFAULT_GATEWAY_BASE_URL = 'https://www.lobstack.ai/api/gateway/v1';

export interface GatewayRuntimeOptions {
  /**
   * Where `/chat/completions` and `/models` live. Defaults to the hosted
   * gateway on `www` -- deliberately not the apex, which redirects.
   */
  gatewayBaseUrl?: string;
  /**
   * The API key, or a function returning it.
   *
   * A function, because the key is entered in Settings while the daemon is
   * running: reading it per request means a key saved at 3pm works at 3pm
   * instead of after a restart. The daemon passes a closure over the vault, so
   * the secret is never held as a field on this object either.
   */
  apiKey?: string | (() => string | null | undefined);
  /**
   * Where session state is kept, so `resumeSession` survives a restart.
   * Without it, sessions live only as long as the process -- which is enough
   * for a unit test and not enough for the approval gate.
   */
  persistDir?: string;
  /** Sent as `x-lobstack-client`. Identifies this consumer in the ledger. */
  clientName?: string;
  /** How many model round trips one turn may take before it gives up. */
  maxToolRounds?: number;
}

const DEFAULT_CLIENT = 'lob-bot';
const DEFAULT_MAX_TOOL_ROUNDS = 12;

/**
 * The server name reported for tools the harness implements itself.
 *
 * Must match what the Copilot adapter reports and what the orchestrator builds
 * routine allowlists from -- a mismatch silently strips every local tool from
 * every routine, `ask_human` included.
 */
const LOCAL_TOOL_SERVER = 'harness';

/* ------------------------------------------------------------------ */
/* Base URL                                                            */
/* ------------------------------------------------------------------ */

export interface ResolvedBase {
  baseUrl: string;
  /** True when the apex was rewritten to www. Worth saying out loud. */
  corrected: boolean;
}

/**
 * Normalise a base URL, and refuse the one that silently breaks auth.
 *
 * `lobstack.ai` 307s to `www.lobstack.ai`, and a client that follows it must
 * drop `Authorization`. A user who typed the bare apex would then be told their
 * perfectly good key was missing. Corrected, and the correction is reported
 * through `auth()` rather than applied in silence.
 */
export function resolveGatewayBase(raw?: string | null): ResolvedBase {
  const input = (raw ?? '').trim() || DEFAULT_GATEWAY_BASE_URL;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return { baseUrl: DEFAULT_GATEWAY_BASE_URL, corrected: false };
  }
  const corrected = url.hostname === 'lobstack.ai';
  if (corrected) url.hostname = 'www.lobstack.ai';
  const path = url.pathname.replace(/\/+$/, '');
  return { baseUrl: `${url.origin}${path}`, corrected };
}

/* ------------------------------------------------------------------ */
/* The wire, and where it stops being the wire                         */
/* ------------------------------------------------------------------ */

interface WireToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/** OpenAI-shaped, and it never leaves this file. */
interface WireMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: WireToolCall[];
  tool_call_id?: string;
}

/** The `x_lobstack` block on the trailing frame, parsed defensively. */
interface Receipt {
  requestId: string | null;
  servedModel: string | null;
  requestedModel: string | null;
  costUsd: number | null;
  savingsUsd: number | null;
  priced: boolean;
  baselineReason: BaselineReason | null;
  baselineModel: string | null;
}

interface StreamResult {
  text: string;
  toolCalls: WireToolCall[];
  finishReason: string | null;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  /** The model the frames reported, which is what actually ran. */
  model: string | null;
  receipt: Receipt | null;
}

function asFiniteNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function asString(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

/**
 * Read `x_lobstack` off a frame.
 *
 * `cost_usd` is null, never 0, when the gateway could not price the call --
 * and this parser must not helpfully turn that into a number. `priced` is only
 * true when the gateway said so: absent means no claim was made.
 */
function parseReceipt(value: unknown): Receipt | null {
  if (typeof value !== 'object' || value === null) return null;
  const o = value as Record<string, unknown>;
  const reason = o['baseline_reason'];
  return {
    requestId: asString(o['request_id']),
    servedModel: asString(o['served_model']),
    requestedModel: asString(o['requested_model']),
    costUsd: asFiniteNumber(o['cost_usd']),
    savingsUsd: asFiniteNumber(o['savings_usd']),
    priced: o['priced'] === true,
    baselineReason: reason === 'named' || reason === 'plan_ceiling' ? reason : null,
    baselineModel: asString(o['baseline_model']),
  };
}

const DONE_SENTINEL = '[DONE]';

/**
 * Split a byte stream into SSE `data:` payloads.
 *
 * The buffer spans chunk boundaries because a JSON frame gets cut in the middle
 * by the network, and parsing per chunk rather than per frame drops tokens --
 * which surfaces as answers ending mid-sentence that nobody can reproduce.
 */
async function* sseFrames(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buffer.indexOf('\n\n')) !== -1) {
      const raw = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      for (const line of raw.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload) yield payload;
      }
    }
  }
}

/**
 * Consume one completion stream.
 *
 * The termination condition is the point of this function, so it is stated
 * once and only once: **the read ends when the server sends `[DONE]` or the
 * transport closes.** It does NOT end on `finish_reason`. That frame arrives
 * before the receipt, and a reader that breaks on it throws away the price,
 * the served model and the saving -- which is the single most common way a
 * client of a metered gateway loses the only thing it is metered for.
 */
async function consumeStream(
  body: ReadableStream<Uint8Array>,
  onText: (delta: string) => void,
): Promise<StreamResult> {
  const out: StreamResult = {
    text: '',
    toolCalls: [],
    finishReason: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    model: null,
    receipt: null,
  };
  /** Accumulated by `index`, because arguments arrive as a string in pieces. */
  const building: Array<{ id: string; name: string; args: string }> = [];

  for await (const payload of sseFrames(body)) {
    if (payload === DONE_SENTINEL) break;

    let frame: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(payload);
      if (typeof parsed !== 'object' || parsed === null) continue;
      frame = parsed as Record<string, unknown>;
    } catch {
      // A half-frame is not worth ending a turn over; the buffer above means
      // the rest of it is already on its way.
      continue;
    }

    const err = frame['error'];
    if (typeof err === 'object' && err !== null) {
      const message = asString((err as Record<string, unknown>)['message']);
      throw new Error(message ?? 'the gateway reported an error mid-stream');
    }

    const model = asString(frame['model']);
    if (model) out.model = model;

    const usage = frame['usage'];
    if (typeof usage === 'object' && usage !== null) {
      const u = usage as Record<string, unknown>;
      const prompt = asFiniteNumber(u['prompt_tokens']) ?? 0;
      const cached =
        asFiniteNumber(
          (u['prompt_tokens_details'] as Record<string, unknown> | undefined)?.['cached_tokens'],
        ) ?? 0;
      // `prompt_tokens` is the whole prompt with cached reads inside it, so the
      // fresh count is the difference. Flooring at zero means a provider that
      // reports them disjointly runs the estimate low rather than double-charging.
      out.tokensIn = prompt >= cached ? prompt - cached : prompt;
      out.tokensCached = cached;
      out.tokensOut = asFiniteNumber(u['completion_tokens']) ?? 0;
    }

    const receipt = parseReceipt(frame['x_lobstack']);
    if (receipt) out.receipt = receipt;

    const choices = frame['choices'];
    if (!Array.isArray(choices) || choices.length === 0) continue;
    const choice = choices[0] as Record<string, unknown>;

    const finish = asString(choice['finish_reason']);
    // Recorded, never acted on. See the note above this function.
    if (finish) out.finishReason = finish;

    const delta = choice['delta'];
    if (typeof delta !== 'object' || delta === null) continue;
    const d = delta as Record<string, unknown>;

    const content = d['content'];
    if (typeof content === 'string' && content.length > 0) {
      out.text += content;
      onText(content);
    }

    const calls = d['tool_calls'];
    if (!Array.isArray(calls)) continue;
    for (const raw of calls) {
      if (typeof raw !== 'object' || raw === null) continue;
      const c = raw as Record<string, unknown>;
      const index = asFiniteNumber(c['index']) ?? building.length;
      const slot = (building[index] ??= { id: '', name: '', args: '' });
      const id = asString(c['id']);
      if (id) slot.id = id;
      const fn = c['function'];
      if (typeof fn === 'object' && fn !== null) {
        const f = fn as Record<string, unknown>;
        const name = asString(f['name']);
        if (name) slot.name = name;
        const args = f['arguments'];
        if (typeof args === 'string') slot.args += args;
      }
    }
  }

  out.toolCalls = building
    .filter((c) => c && c.name)
    .map((c) => ({
      id: c.id || newId('tc'),
      type: 'function' as const,
      function: { name: c.name, arguments: c.args },
    }));
  return out;
}

/* ------------------------------------------------------------------ */
/* Persisted session state                                             */
/* ------------------------------------------------------------------ */

/**
 * A tool call suspended on an approval, stored so it can outlive the process.
 *
 * The whole conversation up to that point is in `history`; this is the one call
 * still hanging, with the request id the UI already has on screen.
 */
interface PendingCall {
  ask: PermissionAsk;
  call: WireToolCall;
  /** The prompt whose turn this suspended, for the log and for context. */
  prompt: string;
}

interface GatewaySessionState {
  sessionId: string;
  threadId: string;
  botId: string;
  turns: number;
  /**
   * The conversation, OpenAI-shaped, minus the system message.
   *
   * The system prompt is composed fresh from the spec on every request rather
   * than stored, so an edited bot profile or new workspace knowledge takes
   * effect on the next turn -- which is what the Copilot adapter gets for free
   * from `systemMessage: { mode: 'append' }`.
   */
  history: WireMessage[];
  /** Tool names the user said "allow for this session" to. */
  sessionApprovals: string[];
  /** Calls this session is suspended on. Plural: the model runs them in parallel. */
  pending: PendingCall[];
  createdAt: string;
  updatedAt: string;
}

function freshState(sessionId: string, spec: StartSessionSpec): GatewaySessionState {
  const now = new Date().toISOString();
  return {
    sessionId,
    threadId: spec.threadId,
    botId: spec.botId,
    turns: 0,
    history: [],
    sessionApprovals: [],
    pending: [],
    createdAt: now,
    updatedAt: now,
  };
}

/** A file on disk is untrusted input, even one we wrote. */
function parseState(raw: string, sessionId: string): GatewaySessionState | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const o = value as Record<string, unknown>;
  const now = new Date().toISOString();
  return {
    sessionId: typeof o['sessionId'] === 'string' ? o['sessionId'] : sessionId,
    threadId: typeof o['threadId'] === 'string' ? o['threadId'] : '',
    botId: typeof o['botId'] === 'string' ? o['botId'] : '',
    turns: typeof o['turns'] === 'number' ? o['turns'] : 0,
    history: parseHistory(o['history']),
    sessionApprovals: Array.isArray(o['sessionApprovals'])
      ? o['sessionApprovals'].filter((k): k is string => typeof k === 'string')
      : [],
    pending: parsePendingList(o['pending']),
    createdAt: typeof o['createdAt'] === 'string' ? o['createdAt'] : now,
    updatedAt: typeof o['updatedAt'] === 'string' ? o['updatedAt'] : now,
  };
}

const WIRE_ROLES = new Set(['system', 'user', 'assistant', 'tool']);

/**
 * Read the stored conversation back.
 *
 * A message that lost a field is dropped rather than repaired. Half a turn is
 * worse than a shorter one: an assistant message whose `tool_calls` did not
 * survive, followed by the `tool` results that answered them, is a request the
 * gateway rejects -- and it would be rejected on every retry, wedging the
 * thread permanently.
 */
function parseHistory(value: unknown): WireMessage[] {
  if (!Array.isArray(value)) return [];
  const out: WireMessage[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const o = item as Record<string, unknown>;
    const role = o['role'];
    if (typeof role !== 'string' || !WIRE_ROLES.has(role)) continue;
    const content = o['content'];
    const message: WireMessage = {
      role: role as WireMessage['role'],
      content: typeof content === 'string' ? content : null,
    };
    const calls = parseWireToolCalls(o['tool_calls']);
    if (calls.length > 0) message.tool_calls = calls;
    if (typeof o['tool_call_id'] === 'string') message.tool_call_id = o['tool_call_id'];
    if (message.role === 'tool' && !message.tool_call_id) continue;
    if (message.role === 'assistant' && message.content === null && !message.tool_calls) continue;
    out.push(message);
  }
  return dropOrphanedToolResults(out);
}

/**
 * Drop `tool` messages whose call is no longer in the history above them.
 *
 * An OpenAI-compatible endpoint 400s on a tool result with no matching call,
 * and a 400 on replay is a thread that can never take another turn. Cheaper to
 * lose one result than to lose the thread.
 */
function dropOrphanedToolResults(messages: WireMessage[]): WireMessage[] {
  const announced = new Set<string>();
  for (const m of messages) {
    for (const c of m.tool_calls ?? []) announced.add(c.id);
  }
  return messages.filter((m) => m.role !== 'tool' || announced.has(m.tool_call_id ?? ''));
}

function parseWireToolCalls(value: unknown): WireToolCall[] {
  if (!Array.isArray(value)) return [];
  const out: WireToolCall[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const o = item as Record<string, unknown>;
    const id = asString(o['id']);
    const fn = o['function'];
    if (!id || typeof fn !== 'object' || fn === null) continue;
    const f = fn as Record<string, unknown>;
    const name = asString(f['name']);
    if (!name) continue;
    out.push({
      id,
      type: 'function',
      function: { name, arguments: typeof f['arguments'] === 'string' ? f['arguments'] : '{}' },
    });
  }
  return out;
}

function parsePendingList(value: unknown): PendingCall[] {
  if (!Array.isArray(value)) return [];
  const out: PendingCall[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const o = item as Record<string, unknown>;
    const ask = o['ask'];
    const call = parseWireToolCalls([o['call']])[0];
    if (!call || typeof ask !== 'object' || ask === null) continue;
    const a = ask as Record<string, unknown>;
    if (typeof a['requestId'] !== 'string' || typeof a['kind'] !== 'string') continue;
    out.push({
      ask: ask as unknown as PermissionAsk,
      call,
      prompt: typeof o['prompt'] === 'string' ? o['prompt'] : '',
    });
  }
  return out;
}

function safeFileName(sessionId: string): string {
  return `${sessionId.replace(/[^A-Za-z0-9_.-]/g, '_')}.json`;
}

/* ------------------------------------------------------------------ */
/* Tool definitions                                                    */
/* ------------------------------------------------------------------ */

interface WireToolDef {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

function toWireTools(specs: LocalToolSpec[]): WireToolDef[] {
  return specs.map((spec) => ({
    type: 'function' as const,
    function: {
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
    },
  }));
}

function formatArgs(args: unknown): string {
  if (args === undefined || args === null) return '';
  if (typeof args === 'string') return args;
  try {
    return JSON.stringify(args, null, 2);
  } catch {
    return String(args);
  }
}

function parseToolArgs(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function describeError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

class GatewayHttp {
  constructor(
    private readonly baseUrl: string,
    private readonly readKey: () => string | null,
    private readonly clientName: string,
  ) {}

  key(): string | null {
    return this.readKey();
  }

  /**
   * One request, with the two settings that make auth work at all.
   *
   * `redirect: 'manual'` and a loud failure on a 3xx, because a followed
   * redirect across hosts arrives without `Authorization` and the gateway then
   * answers a valid key with "missing credentials" -- the bug that made this
   * look broken for three months. The CLI guards the same way.
   */
  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const key = this.readKey();
    if (!key) {
      throw new Error(
        'No Lobstack API key. Add one in Settings, or set LOBSTACK_API_KEY.',
      );
    }
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'x-lobstack-client': this.clientName,
        ...(init.headers ?? {}),
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location') ?? 'somewhere else';
      throw new Error(
        `The gateway redirected to ${location}. A redirect strips the Authorization header, ` +
          `so this would fail as "missing credentials". Point the base URL at the host that ` +
          `answers directly — https://www.lobstack.ai/api/gateway/v1, not the bare domain.`,
      );
    }
    return res;
  }

  async errorText(res: Response): Promise<string> {
    const id = res.headers.get('x-lobstack-request-id');
    let message = `the gateway returned ${res.status}`;
    try {
      const body: unknown = await res.json();
      const err = (body as Record<string, unknown> | null)?.['error'];
      const parsed =
        typeof err === 'string'
          ? err
          : asString((err as Record<string, unknown> | undefined)?.['message']);
      if (parsed) message = parsed;
    } catch {
      /* not JSON */
    }
    return id ? `${message} (request ${id})` : message;
  }
}

/* ------------------------------------------------------------------ */
/* Model mapping                                                       */
/* ------------------------------------------------------------------ */

/**
 * The gateway's tier words, mapped onto ours.
 *
 * Ours drive the router and the spend screen, so an unrecognised tier becomes
 * `balanced` rather than being guessed at from the price -- a wrong tier sends
 * real work to the wrong model.
 */
function toTier(raw: unknown): ModelDescriptor['tier'] {
  const tier = typeof raw === 'string' ? raw.toLowerCase() : '';
  if (tier === 'small' || tier === 'light' || tier === 'fast' || tier === 'mini') return 'light';
  if (tier === 'flagship' || tier === 'large' || tier === 'heavy') return 'heavy';
  return 'balanced';
}

function toDescriptor(raw: unknown): ModelDescriptor | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const id = asString(o['id']);
  if (!id) return null;
  const known = findModel(id);
  if (known) return known;
  const price = (o['price_per_mtok'] ?? {}) as Record<string, unknown>;
  const input = asFiniteNumber(price['input']) ?? 0;
  const output = asFiniteNumber(price['output']) ?? 0;
  return {
    id,
    name: asString(o['label']) ?? id,
    tier: toTier(o['tier']),
    inputUsdPerMTok: input,
    outputUsdPerMTok: output,
    // The gateway does not quote a cache-read rate. A tenth of input is the
    // published ratio across every provider we serve, and guessing high here
    // would make a stable prompt prefix look worthless.
    cachedInputUsdPerMTok: asFiniteNumber(price['cached_input']) ?? Math.round(input * 100) / 1000,
  };
}

/* ------------------------------------------------------------------ */
/* Event bus                                                           */
/* ------------------------------------------------------------------ */

/**
 * Fan-out with a replay buffer, for the same reason `copilot.ts` has one: a
 * session is handed back before the caller can subscribe, and a resumed
 * session re-offers its suspended approval immediately. Without the buffer that
 * ask would be emitted into nothing and the thread would never finish.
 */
class EventBus {
  private readonly handlers = new Set<RuntimeEventHandler>();
  private buffer: RuntimeEvent[] = [];
  private delivered = false;

  emit(event: RuntimeEvent): void {
    if (!this.delivered) {
      if (this.buffer.length < 200) this.buffer.push(event);
      return;
    }
    for (const h of [...this.handlers]) {
      try {
        h(event);
      } catch {
        // A broken subscriber must not take the session down with it.
      }
    }
  }

  subscribe(handler: RuntimeEventHandler): () => void {
    this.handlers.add(handler);
    if (!this.delivered) {
      this.delivered = true;
      const pending = this.buffer;
      this.buffer = [];
      for (const e of pending) {
        try {
          handler(e);
        } catch {
          /* see above */
        }
      }
    }
    return () => {
      this.handlers.delete(handler);
    };
  }
}

/* ------------------------------------------------------------------ */
/* The session                                                         */
/* ------------------------------------------------------------------ */

class GatewaySession implements RuntimeSession {
  readonly sessionId: string;

  private readonly bus = new EventBus();
  private readonly parked = new Map<string, (d: PermissionDecision) => void>();
  private readonly tools: Map<string, LocalToolSpec>;
  private queue: Promise<void> = Promise.resolve();
  private cancelled = false;
  private closed = false;

  constructor(
    private readonly state: GatewaySessionState,
    private readonly spec: StartSessionSpec,
    private readonly http: GatewayHttp,
    private readonly persist: (s: GatewaySessionState) => void,
    private readonly opts: GatewayRuntimeOptions,
    private readonly modelFor: (requested: string) => string,
  ) {
    this.sessionId = state.sessionId;
    this.state.threadId = spec.threadId;
    this.state.botId = spec.botId;
    this.tools = new Map(spec.localTools.map((t) => [t.name, t]));

    /*
     * MCP is not reachable over a chat-completions endpoint.
     *
     * Copilot's SDK runs those servers; a stateless HTTP gateway does not, and
     * pretending otherwise would give a bot a tool list it cannot call. Said
     * once, at session start, rather than failing per call with something the
     * model would try to work around.
     */
    if (spec.mcpServers.length > 0) {
      const names = spec.mcpServers.map((s) => s.name).join(', ');
      this.bus.emit({
        type: 'error',
        message:
          `The gateway engine cannot run MCP servers, so ${spec.mcpServers.length} ` +
          `connector(s) are unavailable on this thread: ${names}. ` +
          `Switch this workspace to the Copilot engine to use them.`,
      });
    }

    if (state.pending.length > 0) {
      // At the head of the queue, so a `send` cannot overtake the calls that
      // were already hanging when the process died. All of them together:
      // they were in flight together, and re-offering them one at a time
      // deadlocks on the first one nobody answers.
      this.queue = Promise.all(state.pending.map((p) => this.reoffer(p))).then(
        () => this.finishResumedTurn(),
        () => undefined,
      );
    }
  }

  on(handler: RuntimeEventHandler): () => void {
    return this.bus.subscribe(handler);
  }

  send(prompt: string): Promise<void> {
    const run = this.queue.then(() => this.runTurn(prompt));
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  decide(requestId: string, decision: PermissionDecision): void {
    const resolve = this.parked.get(requestId);
    if (!resolve) return;
    this.parked.delete(requestId);
    resolve(decision);
  }

  async interrupt(): Promise<void> {
    this.cancelled = true;
    this.releaseParked();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.cancelled = true;
    // Order matters: release the asks first, so a subscriber still attached
    // sees the resulting tool failures before the stream is torn down.
    this.releaseParked();
    this.save();
  }

  /* -------------------------------------------------------------- */

  private releaseParked(): void {
    for (const [id, resolve] of [...this.parked]) {
      this.parked.delete(id);
      resolve({ decision: 'no_user' });
    }
  }

  private save(): void {
    this.state.updatedAt = new Date().toISOString();
    this.persist(this.state);
  }

  /**
   * One turn: a prompt, then model round trips until the model stops asking
   * for tools.
   */
  private async runTurn(prompt: string): Promise<void> {
    if (this.closed) return;
    this.cancelled = false;
    this.state.turns += 1;
    this.state.history.push({ role: 'user', content: prompt });
    this.save();
    await this.drive(prompt);
  }

  /**
   * The round-trip loop, shared by a fresh turn and a resumed one.
   *
   * It ends when the model answers without asking for a tool, when something
   * fails, or when it has asked too many times -- never silently.
   */
  private async drive(prompt: string): Promise<void> {
    const rounds = this.opts.maxToolRounds ?? DEFAULT_MAX_TOOL_ROUNDS;
    for (let round = 0; round < rounds; round += 1) {
      if (this.cancelled || this.closed) return this.idle();

      let result: StreamResult;
      try {
        result = await this.completion();
      } catch (err) {
        this.bus.emit({ type: 'error', message: describeError(err) });
        return;
      }

      if (result.text) {
        this.state.history.push({ role: 'assistant', content: result.text });
      }

      if (result.toolCalls.length === 0) {
        // The turn is over. `message` after `usage`, matching both other
        // adapters, so a host that files cost against the reply has it first.
        this.bus.emit({ type: 'message', text: result.text });
        this.save();
        return this.idle();
      }

      this.state.history.push({
        role: 'assistant',
        content: result.text || null,
        tool_calls: result.toolCalls,
      });
      this.save();

      // In parallel, because the model asked for them in parallel and the
      // approval gate is built for more than one ask being outstanding.
      await Promise.all(result.toolCalls.map((call) => this.runToolCall(call, prompt)));
      if (this.cancelled || this.closed) return this.idle();
    }

    this.bus.emit({
      type: 'error',
      message: `The model kept asking for tools after ${rounds} rounds, so this turn was stopped.`,
    });
  }

  private idle(): void {
    this.bus.emit({ type: 'idle' });
  }

  /** Finish a turn that was resumed from a suspended approval. */
  private async finishResumedTurn(): Promise<void> {
    if (this.closed) return;
    const prompt = lastUserPrompt(this.state.history);
    await this.drive(prompt);
  }

  /**
   * One POST, streamed, and the usage option that makes it worth streaming.
   *
   * `stream_options: { include_usage: true }` is not optional: without it the
   * trailing frame -- the only place a streamed response can carry a price --
   * never arrives, and this adapter would be back to pricing the gateway's
   * tokens against its own rate card.
   */
  private async completion(): Promise<StreamResult> {
    const requested = this.modelFor(this.spec.model);
    const messages: WireMessage[] = [
      { role: 'system', content: this.spec.systemPrompt },
      ...this.state.history,
    ];
    const tools = toWireTools([...this.tools.values()]);
    const started = Date.now();

    const res = await this.http.request('/chat/completions', {
      method: 'POST',
      body: JSON.stringify({
        model: requested,
        messages,
        ...(tools.length > 0 ? { tools } : {}),
        stream: true,
        stream_options: { include_usage: true },
      }),
    });

    if (!res.ok || !res.body) {
      throw new Error(await this.http.errorText(res));
    }

    const result = await consumeStream(res.body, (text) => {
      this.bus.emit({ type: 'text_delta', text });
    });

    this.bus.emit({ type: 'usage', usage: toUsageDelta(result, requested, Date.now() - started) });
    return result;
  }

  /**
   * A tool call, through the approval gate and back.
   *
   * This is the whole reason `tool_calls` is mapped onto `tool_start` /
   * `permission` / `tool_end` rather than getting its own path: the gate the
   * orchestrator already enforces, the card the UI already renders and the
   * audit row the store already writes all work unchanged, and there is exactly
   * one place in this product where a human says yes.
   */
  private async runToolCall(call: WireToolCall, prompt: string): Promise<void> {
    const spec = this.tools.get(call.function.name);
    const args = parseToolArgs(call.function.arguments);

    this.bus.emit({
      type: 'tool_start',
      toolCallId: call.id,
      server: spec ? LOCAL_TOOL_SERVER : 'unknown',
      tool: call.function.name,
      args,
    });

    if (!spec) {
      // The model invented a tool. Told back to it as a failed call rather
      // than as a run-ending error, so it can correct itself.
      return this.finishToolCall(call, false, null, `No tool called ${call.function.name}.`);
    }

    const needsApproval = !spec.readOnly && !this.state.sessionApprovals.includes(spec.name);
    if (needsApproval) {
      const ask: PermissionAsk = {
        requestId: newId('apr'),
        kind: 'custom_tool',
        intention: spec.description,
        // The specific tool, not a category. `ruleFor` keys "allow for this
        // session" on this field, so a coarser value here silently widens
        // every rule minted from it.
        target: spec.name,
        detail: formatArgs(args),
        // The harness's own declaration, never inferred from the name.
        readOnly: spec.readOnly,
        canRememberForSession: true,
        server: LOCAL_TOOL_SERVER,
        args,
      };

      // Written to disk *before* the event goes out, synchronously. The P0
      // spike kills the process the instant it sees a `permission` event, so
      // anything merely scheduled would be lost -- and the harness would be
      // tested against an engine that cannot suspend across a crash.
      this.state.pending = [...this.state.pending, { ask, call, prompt }];
      this.save();

      const decision = await this.park(ask);
      this.state.pending = this.state.pending.filter((p) => p.call.id !== call.id);
      if (decision.decision === 'approve_for_session' && !this.state.sessionApprovals.includes(spec.name)) {
        this.state.sessionApprovals.push(spec.name);
      }
      this.save();

      if (decision.decision === 'deny' || decision.decision === 'no_user') {
        const why =
          decision.decision === 'no_user'
            ? 'No one was available to approve it.'
            : (decision.feedback ?? 'You declined.');
        return this.finishToolCall(call, false, null, `Permission denied: ${why}`);
      }
    }

    try {
      const result = await spec.handler(args);
      return this.finishToolCall(call, true, result ?? null, undefined);
    } catch (err) {
      return this.finishToolCall(call, false, null, describeError(err));
    }
  }

  private park(ask: PermissionAsk): Promise<PermissionDecision> {
    return new Promise<PermissionDecision>((resolve) => {
      this.parked.set(ask.requestId, resolve);
      this.bus.emit({ type: 'permission', ask });
    });
  }

  /**
   * Re-offer an approval this session died holding.
   *
   * The new process never saw the original `tool_start`, so it is replayed with
   * the same call id before the ask goes back out with the same request id --
   * which is what lets the approval row already in the database resolve the
   * call it was created for.
   */
  private async reoffer(pending: PendingCall): Promise<void> {
    const spec = this.tools.get(pending.call.function.name);
    const args = parseToolArgs(pending.call.function.arguments);
    this.bus.emit({
      type: 'tool_start',
      toolCallId: pending.call.id,
      server: spec ? LOCAL_TOOL_SERVER : 'unknown',
      tool: pending.call.function.name,
      args,
    });

    const decision = await this.park(pending.ask);
    this.state.pending = this.state.pending.filter((p) => p.call.id !== pending.call.id);
    this.save();
    if (this.closed) return;

    if (!spec) {
      return this.finishToolCall(pending.call, false, null, 'That tool is no longer available.');
    }
    if (decision.decision === 'deny' || decision.decision === 'no_user') {
      const why =
        decision.decision === 'no_user'
          ? 'No one was available to approve it.'
          : (decision.feedback ?? 'You declined.');
      return this.finishToolCall(pending.call, false, null, `Permission denied: ${why}`);
    }
    if (decision.decision === 'approve_for_session' && !this.state.sessionApprovals.includes(spec.name)) {
      this.state.sessionApprovals.push(spec.name);
    }

    try {
      const result = await spec.handler(args);
      return this.finishToolCall(pending.call, true, result ?? null, undefined);
    } catch (err) {
      return this.finishToolCall(pending.call, false, null, describeError(err));
    }
  }

  /**
   * End a tool call: tell the host, and write the result into the history the
   * next request replays. Both, always -- a `tool_calls` entry with no matching
   * `tool` message makes every later request 400.
   */
  private finishToolCall(
    call: WireToolCall,
    ok: boolean,
    result: unknown,
    error: string | undefined,
  ): void {
    this.bus.emit({
      type: 'tool_end',
      toolCallId: call.id,
      ok,
      result,
      ...(error ? { error } : {}),
    });
    this.state.history.push({
      role: 'tool',
      tool_call_id: call.id,
      content: serialiseToolResult(ok ? result : (error ?? 'The call failed.')),
    });
    this.save();
  }
}

function serialiseToolResult(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return String(value);
  }
}

/** The prompt a resumed turn is finishing, for context in the next request. */
function lastUserPrompt(history: WireMessage[]): string {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const m = history[i];
    if (m?.role === 'user' && typeof m.content === 'string') return m.content;
  }
  return '';
}

/**
 * Turn one streamed response into a `UsageDelta`.
 *
 * The receipt wins over anything computed locally, and its absence is reported
 * rather than papered over: `costUsd: null` with `priced: false` says the
 * gateway served the call and could not price it. That is the whole reason the
 * field is nullable -- a local rate card would have printed a confident $0.00
 * next to a real charge, which is exactly what this repository used to do.
 */
function toUsageDelta(result: StreamResult, requested: string, latencyMs: number): UsageDelta {
  const receipt = result.receipt;
  const served = receipt?.servedModel ?? result.model ?? requested;
  return {
    // Filed under the served model: that is where the money went. The
    // requested model travels beside it rather than instead of it.
    model: served,
    tokensIn: result.tokensIn,
    tokensOut: result.tokensOut,
    tokensCached: result.tokensCached,
    costUsd: receipt ? receipt.costUsd : null,
    latencyMs,
    basis: 'receipt',
    servedModel: served,
    requestedModel: receipt?.requestedModel ?? requested,
    savingsUsd: receipt?.savingsUsd ?? null,
    baselineReason: receipt?.baselineReason ?? null,
    baselineModel: receipt?.baselineModel ?? null,
    priced: receipt?.priced ?? false,
    requestId: receipt?.requestId ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* The runtime                                                         */
/* ------------------------------------------------------------------ */

export function createGatewayRuntime(opts: GatewayRuntimeOptions = {}): AgentRuntime {
  const { baseUrl, corrected } = resolveGatewayBase(opts.gatewayBaseUrl);
  const readKey = (): string | null => {
    const raw = typeof opts.apiKey === 'function' ? opts.apiKey() : opts.apiKey;
    const key = raw?.trim();
    return key ? key : null;
  };
  const http = new GatewayHttp(baseUrl, readKey, opts.clientName ?? DEFAULT_CLIENT);

  /** Sessions this process is holding. Survives close(); not a restart. */
  const states = new Map<string, GatewaySessionState>();
  /** The gateway's catalogue, once fetched. Null until it answers. */
  let catalogue: ModelDescriptor[] | null = null;

  /**
   * Synchronous, for the same reason the mock's is: the suspended approval is
   * written before its event is emitted, and the spike kills the process on
   * that event. An awaited write would still be queued when the signal lands.
   */
  function persist(state: GatewaySessionState): void {
    states.set(state.sessionId, state);
    const dir = opts.persistDir;
    if (!dir) return;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, safeFileName(state.sessionId)),
        JSON.stringify(state, null, 2),
        'utf8',
      );
    } catch {
      // Losing persistence must not fail a run; it only costs the resume.
    }
  }

  async function load(sessionId: string): Promise<GatewaySessionState | null> {
    const inMemory = states.get(sessionId);
    if (inMemory) return inMemory;
    const dir = opts.persistDir;
    if (!dir) return null;
    try {
      const raw = await readFile(join(dir, safeFileName(sessionId)), 'utf8');
      const parsed = parseState(raw, sessionId);
      if (parsed) states.set(sessionId, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  async function fetchModels(): Promise<ModelDescriptor[]> {
    const res = await http.request('/models');
    if (!res.ok) throw new Error(await http.errorText(res));
    const body: unknown = await res.json();
    const data = (body as Record<string, unknown> | null)?.['data'];
    if (!Array.isArray(data)) return [];
    return data.map(toDescriptor).filter((m): m is ModelDescriptor => m !== null);
  }

  /**
   * Reconcile what the orchestrator asked for with what this gateway will take.
   *
   * A bot's model policy is a list of ids chosen under whichever engine was
   * running when it was configured, and those ids need not exist here. Sending
   * one anyway is a 400 in the middle of somebody's sentence. Delegating
   * instead is a worse price at worst, and the receipt says plainly that the
   * choice was delegated -- `requested_model: auto`, which the spend screen
   * labels a plan-ceiling comparison rather than a saving.
   */
  function modelFor(requested: string): string {
    const want = requested.trim();
    if (!want) return DELEGATED_MODEL;
    if (want === DELEGATED_MODEL) return DELEGATED_MODEL;
    if (!catalogue) return want; // No catalogue yet; trust the caller.
    return catalogue.some((m) => m.id === want) ? want : DELEGATED_MODEL;
  }

  function openSession(state: GatewaySessionState, spec: StartSessionSpec): RuntimeSession {
    persist(state);
    return new GatewaySession(state, spec, http, persist, opts, modelFor);
  }

  return {
    engine: 'gateway',

    async start(): Promise<void> {
      // Nothing to connect to: the gateway is stateless HTTP. The catalogue is
      // warmed here so `modelFor` can reconcile the first request rather than
      // trusting an id it has no way to check yet, and a missing key or a dead
      // host is reported through `auth()` rather than by refusing to boot.
      if (!readKey()) return;
      try {
        catalogue = await fetchModels();
      } catch {
        catalogue = null;
      }
    },

    async stop(): Promise<void> {
      for (const state of states.values()) persist(state);
    },

    async auth(): Promise<AuthStatus> {
      if (!readKey()) {
        return {
          authenticated: false,
          method: 'none',
          detail: 'No Lobstack API key yet. Add one in Settings — get a key at lobstack.ai/start.',
        };
      }
      try {
        const models = await fetchModels();
        catalogue = models;
        const note = corrected
          ? ' (base URL corrected to www — the bare domain redirects, and a redirect drops the key)'
          : '';
        return {
          authenticated: true,
          method: 'byok',
          detail: `Lobstack Gateway at ${baseUrl} — ${models.length} models${note}`,
        };
      } catch (err) {
        return { authenticated: false, method: 'none', detail: describeError(err) };
      }
    },

    async models(): Promise<ModelDescriptor[]> {
      try {
        const models = await fetchModels();
        catalogue = models;
        if (models.length > 0) return models;
      } catch {
        /* offline, or no key yet */
      }
      // The shipped catalogue is still what the model picker and the router
      // need to render something. It is labelled as our table, not the
      // gateway's, everywhere it is shown.
      return catalogue ?? MODEL_CATALOG;
    },

    async startSession(spec: StartSessionSpec): Promise<RuntimeSession> {
      const sessionId = `gw_${newId('run').slice(4)}`;
      return openSession(freshState(sessionId, spec), spec);
    },

    /**
     * Reattach to a session by id.
     *
     * There is nothing on the far side to reattach to, so this is a local
     * replay: the stored history becomes the next request's `messages`, and any
     * approval the process died holding is re-offered with the request id it
     * already had. An unknown id gets a fresh session under that same id rather
     * than an error -- a thread row pointing at a session from another engine
     * must not be a thread that can never take another turn.
     */
    async resumeSession(sessionId: string, spec: StartSessionSpec): Promise<RuntimeSession> {
      const state = (await load(sessionId)) ?? freshState(sessionId, spec);
      state.sessionId = sessionId;
      return openSession(state, spec);
    },
  };
}
