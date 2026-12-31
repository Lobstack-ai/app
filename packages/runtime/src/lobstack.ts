/**
 * The Lobstack Gateway adapter.
 *
 * The second real engine, and the one that makes this product part of its own
 * company's stack. Copilot is unchanged and still the default; this is chosen
 * by setting `engine: "lobstack"` and giving it a key.
 *
 * WHAT IT BUYS
 *
 * The app ran entirely on GitHub's subscription. Every token a bot spent was
 * billed by GitHub, metered by GitHub, and invisible to the Console — the
 * desktop product of an inference company never touched that company's
 * inference. Through this adapter every request is an ordinary Gateway call, so
 * it is priced, metered and visible in the Console the moment it happens, and
 * the cost shown in the Spend view is the Gateway's own number rather than a
 * local estimate from published rates.
 *
 * WHAT COPILOT GIVES FREE AND THIS FILE HAS TO WRITE
 *
 * The Copilot SDK is an agent runtime: it owns the loop, decides when a tool
 * runs, and asks permission through a callback. The Gateway is an inference
 * endpoint — it answers one request at a time and has no opinion about tools.
 * So the loop lives here: send, read the stream, run whatever tools came back,
 * append the results, send again, until the model stops asking. That loop, the
 * approval gate in front of every non-read-only call, and the SSE parsing are
 * the substance of this file.
 *
 * CONNECTORS
 *
 * Every connector in the catalogue is an MCP server, and the Copilot SDK
 * spawns and supervises them itself — which is why this engine shipped with
 * connectors disabled. `mcp.ts` is the client that was missing. A session now
 * connects its servers on open, offers their tools to the model namespaced as
 * `server__tool`, and gates each one on the server's own `readOnlyHint` rather
 * than on its name.
 *
 * A connector that fails to start does not fail the session: the bot is told,
 * in one line, which ones are unavailable and why, because a bot silently
 * missing half its abilities is worse than one that says so.
 */

import { approvedByPerson, MessageOrder, reachesOutside, refusal } from './messageOrder.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { McpPool, type McpResultImage, type McpTool } from './mcp.js';
import { fetchRetrying } from './retry.js';
import { cleanRunId, RunFinisher, runIdHeaders } from './runFinish.js';
import { agentIdHeaders } from './agentIds.js';
import { newMeter, readOpenAiUsage, type Meter } from './meter.js';
import {
  reasoningOf,
  recheckReoffered,
  endedEarly,
  streamStopped,
  STREAM_CUT_OFF,
  controlSignal,
  describeError,
  freshState,
  kindFor,
  irreversibleWord,
  localToolOutput,
  remoteToolOutput,
  connectorNote,
  callFingerprint,
  detailForCall,
  intentionForCall,
  targetForCall,
  parseState,
  prettyArgs,
  safeFileName,
  sseEvents,
  toWireTools,
  connectorsNote,
  type PendingAskState,
  type SessionState as WireSessionState,
  type StreamChoiceDelta,
  type WireToolCall,
  TurnWatch,
  NO_PARAMETERS,
  appendToLastToolResult,
  DEFAULT_MAX_TOOL_ROUNDS,
  roundsLeftNote,
  WRAP_UP_ROUNDS,
  deniedText,
  wrapUpNote,
  resolveToolName,
  unknownToolText,
} from './wire.js';
import { ToolArgsGate } from './toolArgs.js';
import {
  DEFAULT_WINDOW_TOKENS,
  MAX_REFITS,
  WINDOW_SHARE,
  capToolResult,
  fitTranscript,
  isContextRefusal,
  refitShare,
  shortArguments,
  transcriptBudget,
  windowFromRefusal,
  type TranscriptView,
} from './compact.js';
import {
  type TurnOptions,
  CLIENT_TAG_HEADER,
  clientTagFor,
  COMMON_IMAGE_MEDIA_TYPES,
  MODEL_CATALOG,
  newId,
  type AgentRuntime,
  type ApprovalKind,
  type LocalToolSpec,
  type BaselineReason,
  type RunFinishStatus,
  type RuntimeImage,
  type CostBasis,
  type AuthStatus,
  type ModelDescriptor,
  type PermissionAsk,
  type PermissionDecision,
  type RuntimeEvent,
  type RuntimeEventHandler,
  type RuntimeSession,
  type StartSessionSpec,
  splitToolImages,
  FREE_CREDIT_USED,
  isFreeCreditUsedRefusal,
  isOutOfCreditRefusal,
  outOfCreditMessage,
  estimateTokens,
  isFallbackWorthy,
  nextFallback,
  planCall,
  servedOutsideLimits,
  type RouteInfo,
  trimTrailing,
  withEdits,
  ROUTER_NAME,
} from '@harness/core';

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

export interface LobstackRuntimeOptions {
  /** `lsk_live_...`. Falls back to LOBSTACK_API_KEY. */
  apiKey?: string;
  /** Defaults to https://lobstack.ai, or LOBSTACK_BASE_URL. */
  baseUrl?: string;
  /** Where session transcripts are kept, so a thread survives a restart. */
  persistDir?: string;
  clientName?: string;
  /**
   * What every Gateway call carries as `x-lobstack-client`: `lobstack-app/0.8.0`.
   *
   * Separate from `clientName`, which the daemon sets to the product id for
   * the Copilot SDK's benefit (`agent-harness`, kept for the data directory's
   * sake). The Gateway attributes usage by this header -- the sign-in
   * contract fixes its shape as `<client>/<version>` -- so it gets its own
   * field rather than inheriting a name chosen for a different reader.
   */
  gatewayClient?: string;
  /**
   * What every Gateway call carries as `x-lobstack-device`
   * (`kind=desktop; platform=macos; name=…; version=0.11.28`): which of the
   * person's devices is calling, for Phase 0's device list. Read per call, so
   * a name the OS reports after the engine was built is the one sent.
   */
  gatewayDevice?: () => string;
  /** Stop a runaway loop. Each round trip is one model call. */
  maxToolRounds?: number;
  /** Test seam. */
  fetchImpl?: typeof fetch;
}

const DEFAULT_BASE_URL = 'https://lobstack.ai';
const DEFAULT_CLIENT_NAME = 'lobstack-app';

/**
 * The reply limit asked of the Gateway on every call.
 *
 * Sent because NOT sending one meant the Gateway's default -- 4,096 tokens on
 * its Anthropic route -- and a document written into one `post_document` call
 * ran past it, arrived cut off, and looped (see "THE LOOP THIS SECTION ENDS" in
 * wire.ts). 8,192 is the same number the BYOK engine sends: inside the output
 * ceiling of every model the Gateway routes to, so it never turns into a 400
 * when the router or the person picks a smaller model. The Gateway clamps it
 * further to the plan's own cap and says so in a header.
 */
const GATEWAY_MAX_TOKENS = 8192;

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

/**
 * `fetch`, following redirects ourselves so the credential survives one.
 *
 * lobstack.ai 307s to www.lobstack.ai, and every standards-compliant client —
 * Node's fetch included — drops the Authorization header when a redirect
 * changes host. That is correct behaviour and it made the documented base URL
 * unusable: the Gateway answered "missing credentials" to callers holding a
 * perfectly good key.
 *
 * The domain should be fixed, and this still should not trust that it was. We
 * know exactly who we are talking to, so re-attaching our own header to a
 * redirect between the HTTPS apex and www origins is safe in a way a
 * general-purpose client can never assume. Other cross-origin redirects are
 * not followed: dropping the credential alone would still leak the prompt.
 */
async function fetchKeepingAuth(
  f: typeof fetch,
  url: string,
  init: RequestInit & { headers: Record<string, string> },
  hops = 3,
): Promise<Response> {
  let target = url;
  for (let i = 0; i <= hops; i += 1) {
    const res = await f(target, { ...init, redirect: 'manual' });
    if (res.status < 300 || res.status > 399) return res;
    const location = res.headers.get('location');
    if (!location) return res;
    const current = new URL(target);
    const next = new URL(location, current);
    const lobstackHosts = new Set(['lobstack.ai', 'www.lobstack.ai']);
    const trustedAlias = current.protocol === 'https:' && next.protocol === 'https:' &&
      current.port === '' && next.port === '' &&
      lobstackHosts.has(current.hostname) && lobstackHosts.has(next.hostname);
    if (next.username || next.password || (current.origin !== next.origin && !trustedAlias)) {
      return res;
    }
    target = next.toString();
  }
  throw new Error('Too many Gateway redirects.');
}

/**
 * Every request this engine makes goes to the Gateway, so the device line is
 * added once, here, rather than at each of the four places that build headers.
 * A header value is never allowed to carry a line break (device.ts cleans it;
 * this refuses rather than trusts).
 */
function withDeviceHeader(f: typeof fetch, device: (() => string) | undefined): typeof fetch {
  if (!device) return f;
  return ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    let value = '';
    try {
      value = device();
    } catch {
      /* no line, then */
    }
    if (!value || /[\r\n]/.test(value)) return f(input, init);
    const given = init?.headers;
    // Kept a plain object when it was one: the engine's own calls (and the tests' fakes) read it that way.
    let headers: NonNullable<RequestInit['headers']>;
    if (given instanceof Headers || Array.isArray(given)) {
      const h = new Headers(given);
      h.set('x-lobstack-device', value);
      headers = h;
    } else {
      headers = { ...(given ?? {}), 'x-lobstack-device': value };
    }
    return f(input, { ...init, headers });
  }) as typeof fetch;
}

/* ------------------------------------------------------------------ */
/* Wire types                                                          */
/* ------------------------------------------------------------------ */

/**
 * A user turn is a string, or a list of parts when it carries an image.
 *
 * Both shapes, not just the list: sending `[{type:'text',...}]` for every turn
 * would be uniform and would also change the bytes on the wire for every
 * existing conversation, including the ones already persisted to disk for
 * resume. A string stays a string.
 *
 * The Gateway passes these through to the provider — `src/lib/gateway/types.ts`
 * says so, and its `lastUserText` walks the parts to score complexity, so
 * routing still sees the text when an image is alongside it.
 */
type WirePart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

type WireMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | WirePart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: WireToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

/**
 * How compact.ts reads and rewrites this engine's transcript. A message with
 * images (parts) is left whole: its text is not one string.
 */
const GATEWAY_VIEW: TranscriptView<WireMessage> = {
  role: (m) => m.role,
  text: (m) => (typeof m.content === 'string' ? m.content : null),
  withText: (m, text) => ({ ...m, content: text }) as WireMessage,
  shortCalls: (m) => {
    if (m.role !== 'assistant' || !m.tool_calls?.length) return null;
    const short = m.tool_calls.map((c) => shortArguments(c.function.arguments));
    return short.some(Boolean) ? { ...m, tool_calls: m.tool_calls.map((c, i) => (short[i] ? { ...c, function: { ...c.function, arguments: short[i]! } } : c)) } : null;
  },
};

/**
 * The Lobstack extension on the trailing usage frame.
 *
 * `cost_usd` is what the org is charged for this request, computed by the party
 * doing the charging. `null` is not zero: it means the Gateway could not price
 * the model, and a client that renders it as $0.00 has written off a real
 * charge.
 *
 * `savings_usd` is a subtraction, and `baseline_reason` is the only thing that
 * says what it was subtracted from. `named` means the caller asked for a model
 * and the router served a cheaper one. `plan_ceiling` means the caller sent
 * `auto` and named nothing, so the Gateway measured against the priciest model
 * the plan allows — a real comparison, and not one the customer asked for.
 * Reading the saving without the reason is how a client comes to claim credit
 * for the second as if it were the first.
 */
interface LobstackUsageExtension {
  request_id?: string;
  served_model?: string;
  requested_model?: string;
  routed?: boolean;
  cost_usd?: number | null;
  savings_usd?: number | null;
  baseline_model?: string | null;
  baseline_reason?: string | null;
  baseline_cost_usd?: number | null;
  priced?: boolean;
  /** "claude-sonnet-5: out of credit" when the Gateway's own failover served the call. */
  fallback?: string;
}

/**
 * What the Gateway said about how it chose, off the response headers. They are
 * written before the stream starts, so they arrive on a streamed call too
 * (lobstack repo, chat/completions/route.ts `routingHeaders`). Its own reason
 * string is not among them: the tier, the score and the tool count are, and
 * `describeRoute` words the reason from those.
 */
function routeHeaders(h: Headers): Pick<RouteInfo, 'model' | 'tier' | 'complexity' | 'routed' | 'gatewayFallback' | 'requestId'> {
  const complexity = Number(h.get('x-lobstack-complexity'));
  const routed = h.get('x-lobstack-routed');
  return {
    model: nonEmpty(h.get('x-lobstack-model')) ?? '',
    tier: nonEmpty(h.get('x-lobstack-tier')),
    complexity: h.get('x-lobstack-complexity') !== null && Number.isFinite(complexity) ? complexity : null,
    routed: routed === 'true' ? true : routed === 'false' ? false : null,
    gatewayFallback: nonEmpty(h.get('x-lobstack-fallback')),
    requestId: nonEmpty(h.get('x-lobstack-request-id')),
  };
}

/** The baseline, off the receipt, in the shape `UsageDelta` carries. */
interface Baseline {
  savingsUsd: number | null;
  baselineModel: string | null;
  baselineReason: BaselineReason | null;
  baselineCostUsd: number | null;
}

const NO_BASELINE: Baseline = {
  savingsUsd: null,
  baselineModel: null,
  baselineReason: null,
  baselineCostUsd: null,
};

/**
 * Read the baseline off the receipt, refusing anything it does not recognise.
 *
 * An unknown `baseline_reason` — a newer Gateway, a typo, a proxy rewriting the
 * frame — becomes null rather than being passed through. Null is read as the
 * unnamed case downstream, so the one failure this cannot produce is a saving
 * that claims to be like-for-like when nothing said it was.
 */
function readBaseline(metered: LobstackUsageExtension | null): Baseline {
  if (!metered) return NO_BASELINE;
  const reason = metered.baseline_reason;
  return {
    savingsUsd: finite(metered.savings_usd),
    baselineModel: nonEmpty(metered.baseline_model),
    baselineReason: reason === 'named' || reason === 'plan_ceiling' ? reason : null,
    baselineCostUsd: finite(metered.baseline_cost_usd),
  };
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** One entry of the Gateway's OpenAI-compatible `/v1/models` listing. */
interface GatewayModel {
  id: string;
  label?: string;
  tier?: string;
  price_per_mtok?: { input?: number; output?: number };
}

/**
 * The Gateway names five tiers; the app's picker groups into three. Anything
 * unrecognised lands in `balanced` rather than being hidden — a model we cannot
 * classify is still a model the Gateway will serve.
 */
const TIER_MAP: Record<string, ModelDescriptor['tier']> = {
  nano: 'light',
  small: 'light',
  standard: 'balanced',
  premium: 'balanced',
  flagship: 'heavy',
  /*
   * The Gateway's own router reports `tier: 'router'`, which is not a tier —
   * it reaches all of them. `balanced` is the honest middle to sort it under,
   * and `router: true` below is what the UI actually reads.
   */
  router: 'balanced',
};

/** The Gateway marks its router with this tier, and nothing else uses it. */
const ROUTER_TIER = 'router';

/**
 * The Gateway's published rates, fetched once per runtime.
 *
 * The alternative — the rate card bundled in `@harness/core` — is six models
 * against the thirty the Gateway serves, and its prices are a copy that drifts
 * every time a provider reprices. It stays as the last resort for the Copilot
 * engine, which has no seller to ask; on this engine the seller is one request
 * away and is the only authority on its own prices.
 */
class RateCard {
  private rates = new Map<string, { in: number; out: number }>();
  private loading: Promise<void> | null = null;
  /**
   * One attempt per runtime, success or failure.
   *
   * Without this, a Gateway that does not publish prices is re-asked on every
   * unpriced turn — and the turns that reach this path are exactly the ones
   * where it will not answer, so the retry is guaranteed to be wasted.
   */
  private tried = false;

  constructor(private readonly fetchModels: () => Promise<Response>) {}

  /** Best-effort and never throws: a missing rate card costs a label, not a turn. */
  async load(): Promise<void> {
    if (this.tried) return this.loading ?? undefined;
    this.tried = true;
    this.loading ??= (async () => {
      try {
        const res = await this.fetchModels();
        if (!res.ok) return;
        const body = (await res.json()) as {
          data?: { id?: string; price_per_mtok?: { input?: number; output?: number } }[];
        };
        for (const m of body.data ?? []) {
          const i = m.price_per_mtok?.input;
          const o = m.price_per_mtok?.output;
          if (m.id && typeof i === 'number' && typeof o === 'number') {
            this.rates.set(m.id, { in: i, out: o });
          }
        }
      } catch {
        /* offline, or an older Gateway that does not publish prices */
      }
    })();
    await this.loading;
  }

  /** Null when we hold no rate for this model — never a zero standing in for one. */
  price(model: string, tokensIn: number, tokensOut: number): number | null {
    const r = this.rates.get(model);
    if (!r) return null;
    const usd = (tokensIn / 1_000_000) * r.in + (tokensOut / 1_000_000) * r.out;
    return Math.round(usd * 100_000) / 100_000;
  }
}

/* ------------------------------------------------------------------ */
/* Persisted state                                                     */
/* ------------------------------------------------------------------ */

/**
 * The Gateway's transcript is a Chat Completions message list; everything else
 * about a session on disk is the shared envelope in `wire.ts`.
 */
type SessionState = WireSessionState<WireMessage>;

/* ------------------------------------------------------------------ */
/* The session                                                         */
/* ------------------------------------------------------------------ */

class LobstackSession implements RuntimeSession {
  readonly sessionId: string;

  private readonly handlers = new Set<RuntimeEventHandler>();
  private readonly pendingDecisions = new Map<string, (d: PermissionDecision) => void>();
  private replay: RuntimeEvent[] = [];
  private delivered = false;
  private queue: Promise<void> = Promise.resolve();
  private cancelled = false;
  private closed = false;
  private controller: AbortController | null = null;
  /** Context windows this session has been told by a refusal, by model (compact.ts). */
  private readonly windows = new Map<string, number>();

  constructor(
    private readonly state: SessionState,
    private readonly spec: StartSessionSpec,
    private readonly opts: Required<Pick<LobstackRuntimeOptions, 'baseUrl' | 'maxToolRounds'>> &
      LobstackRuntimeOptions,
    private readonly apiKey: string,
    private readonly f: typeof fetch,
    private readonly persist: (s: SessionState) => void,
    private readonly mcp: McpPool,
    private readonly rates: RateCard,
    private readonly finisher: RunFinisher,
  ) {
    this.sessionId = state.sessionId;
    this.state.model = spec.model;
    this.state.threadId = spec.threadId;
    this.state.botId = spec.botId;

    // The system prompt is rebuilt from the newest spec every time, so a bot
    // whose instructions changed takes effect on resume rather than replaying
    // the prompt it was created with.
    // Which connectors started (and with what) and which did not: a current
    // statement that outranks a transcript saying otherwise. See connectorsNote.
    const note = connectorsNote(mcp.status(), mcp.tools());
    const system = note ? `${spec.systemPrompt}\n\n${note}` : spec.systemPrompt;
    this.state.messages = [
      { role: 'system', content: system },
      ...this.state.messages.filter((m) => m.role !== 'system'),
    ];

    // Re-offer anything this session died holding, ahead of any new send.
    if (state.pending.length > 0) {
      /* Every call answered first, then one model call for the turn: the transcript needs every
         tool_call_id answered before the next request, and two follow-ups would race on it. */
      this.order.begin();
      this.queue = Promise.all(state.pending.map((p) => this.reoffer(p).finally(() => this.order.end(p.call.id, 'done'))))
        .then(() => this.finishResumedTurn())
        .then(
          () => undefined,
          () => undefined,
        );
    }
  }

  on(handler: RuntimeEventHandler): () => void {
    this.handlers.add(handler);
    if (!this.delivered) {
      this.delivered = true;
      const buffered = this.replay;
      this.replay = [];
      for (const e of buffered) {
        try {
          handler(e);
        } catch {
          /* a broken subscriber must not take the session down */
        }
      }
    }
    return () => {
      this.handlers.delete(handler);
    };
  }

  /** The thinking dial for the turn in progress. See TurnOptions. */
  private turn: TurnOptions = {};

  send(prompt: string, images: readonly RuntimeImage[] = [], opts: TurnOptions = {}): Promise<void> {
    const run = this.queue.then(() => {
      // The Gateway takes a model per call, so the dial's model applies to
      // this turn and every tool round inside it. It does not take a caller's
      // reasoning setting today, so `reasoning` is not sent (see effort.ts).
      this.turn = opts;
      return this.runTurn(prompt, images);
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  decide(requestId: string, decision: PermissionDecision): void {
    const resolve = this.pendingDecisions.get(requestId);
    if (!resolve) return;
    this.pendingDecisions.delete(requestId);
    resolve(decision);
  }

  async interrupt(): Promise<void> {
    this.cancelled = true;
    this.controller?.abort();
    this.releasePending();
  }

  async close(): Promise<void> {
    this.closed = true;
    this.cancelled = true;
    this.controller?.abort();
    this.releasePending();
    this.handlers.clear();
    this.persist(this.state);
    // Every connector is a child process or an open socket. Not closing these
    // is how a workspace ends the day with thirty orphaned `npx` processes.
    await this.mcp.close();
  }

  /* -------------------------------------------------------------- */

  private releasePending(): void {
    for (const [id, resolve] of [...this.pendingDecisions]) {
      this.pendingDecisions.delete(id);
      resolve({ decision: 'no_user' });
    }
  }

  /** Every event leaves through the turn watch: see TurnWatch in wire.ts. */
  private emit(event: RuntimeEvent): void {
    if (event.type === 'tool_end') this.order.end(event.toolCallId, event.ok ? 'done' : 'failed');
    for (const e of this.watch.see(event)) this.deliver(e);
  }

  /** Every call's arguments are read, repaired and checked here first (toolArgs.ts). */
  private readonly args = new ToolArgsGate();
  private readonly watch = new TurnWatch();
  /** Which calls of one message wait for which. */
  private readonly order = new MessageOrder();

  private deliver(event: RuntimeEvent): void {
    if (!this.delivered) {
      if (this.replay.length < 200) this.replay.push(event);
      return;
    }
    for (const h of [...this.handlers]) {
      try {
        h(event);
      } catch {
        /* ignore */
      }
    }
  }

  private save(): void {
    this.state.updatedAt = new Date().toISOString();
    this.persist(this.state);
  }

  /**
   * One user turn: model call, tools, model call, until it stops asking.
   *
   * Every iteration is a billable Gateway request, which is the point — and
   * also why `maxToolRounds` exists. A model that loops on a failing tool would
   * otherwise spend until someone noticed.
   */
  private async runTurn(prompt: string, images: readonly RuntimeImage[] = []): Promise<void> {
    if (this.closed) return;
    this.cancelled = false;
    this.state.turns += 1;
    this.watch.begin();
    this.args.begin();
    this.state.messages.push({ role: 'user', content: userContent(prompt, images) });
    this.save();

    await this.toolLoop();
  }

  /**
   * Model call, tools, model call, until it stops asking: the rest of a turn
   * once its prompt is in the transcript. Also how a turn a restart cut short
   * is finished (`finishResumedTurn`), so the model can still use tools there.
   */
  private async toolLoop(): Promise<void> {
    const rounds = this.spec.rounds ?? this.opts.maxToolRounds;
    try {
      for (let round = 0; round < rounds; round += 1) {
        await this.spec.hold?.();
        const result = await this.callModel();
        if (this.cancelled) return this.finishEarly();

        if (result.toolCalls.length === 0) {
          this.state.messages.push({ role: 'assistant', content: result.text });
          this.emit({ type: 'message', text: result.text });
          this.save();
          this.emit({ type: 'idle' });
          return;
        }

        // Before the calls are stored: repaired arguments are stored clean, and
        // a cut-off call's half-written ones become `{}` so they are not resent
        // on every later round.
        this.args.take(result.toolCalls, result);

        this.state.messages.push({
          role: 'assistant',
          content: result.text || null,
          tool_calls: result.toolCalls,
        });
        this.save();

        // In parallel, deliberately: two calls the model issued together should
        // be approved together, not one after the other. That is also the case
        // the approval card's own `args` field exists for.
        // What one of them may depend on is messageOrder.ts.
        this.order.begin();
        await Promise.all(result.toolCalls.map((c) => this.runToolCall(c).finally(() => this.order.end(c.id, 'done'))));
        if (this.cancelled) return this.finishEarly();
        /* After the WHOLE round, once every tool_call_id has been answered. */
        this.flushToolImages();
        if (this.watch.stop) return await this.wrapUp(this.watch.stop);
        /* Notes for the next round: a tool that keeps failing, and rounds running out. */
        const notes = this.watch.takeNotes();
        const left = rounds - (round + 1);
        if (left > 0 && left <= WRAP_UP_ROUNDS) notes.push(roundsLeftNote(left));
        if (appendToLastToolResult(this.state.messages, notes)) this.save();
      }

      return await this.wrapUp(`This turn has used all ${rounds} of its tool rounds.`);
    } catch (err) {
      if (this.cancelled) return this.finishEarly();
      this.emit({ type: 'error', message: describeError(err) });
    }
  }

  private async finishEarly(): Promise<void> {
    this.save();
    this.emit({ type: 'idle' });
  }

  /**
   * Out of rounds, or a tool failing the same way again and again: one last
   * model call with tools switched off, asked for the results so far, what did
   * not work and the next step. A turn that ran out of road still ends in an
   * answer a person can use; only if that call fails too does it end as an
   * error, with the reason it stopped.
   */
  private async wrapUp(reason: string): Promise<void> {
    appendToLastToolResult(this.state.messages, [wrapUpNote(reason)]);
    this.save();
    let text = '';
    try {
      await this.spec.hold?.();
      const result = await this.callModel({ tools: false });
      if (this.cancelled) return this.finishEarly();
      text = result.text.trim();
    } catch (err) {
      if (this.cancelled) return this.finishEarly();
      this.emit({ type: 'error', message: `${reason} ${describeError(err)}` });
      return;
    }
    if (!text) {
      this.emit({ type: 'error', message: reason });
      return;
    }
    this.state.messages.push({ role: 'assistant', content: text });
    this.emit({ type: 'message', text });
    this.save();
    this.emit({ type: 'idle' });
  }

  /** Approval gate, execution, and the tool result the next round reads. */
  private async runToolCall(call: WireToolCall): Promise<void> {
    /* A name the model spelt a little wrong, made right in the transcript too (wire.ts `resolveToolName`). */
    const meant = resolveToolName(call.function.name, this.spec.localTools.map((t) => t.name), this.mcp.tools());
    if (meant && meant !== call.function.name) call.function.name = meant;
    const name = call.function.name;
    const local = this.spec.localTools.find((t) => t.name === name);
    const remote = local ? undefined : this.mcp.find(name);
    this.order.add(call.id, name, { changes: !(local ?? remote)?.readOnly, asks: local?.asksPerson === true });
    const outside = reachesOutside(local, remote);

    // Arguments that were cut off, unreadable or not what the tool's schema
    // allows never reach a tool or an approval card. The model is told exactly
    // why, which is its one retry; see ToolArgsGate.
    const schema = local ? (local.parameters ?? NO_PARAMETERS) : remote?.parameters;
    const verdict = this.args.check(call, schema);
    if (!verdict.ok) {
      this.emit({
        type: 'tool_start',
        toolCallId: call.id,
        server: remote ? remote.server : 'local',
        tool: remote ? remote.tool : name,
        args: verdict.args,
        argCheck: verdict.argCheck,
      });
      this.pushToolResult(call, verdict.message);
      this.emit({ type: 'tool_end', toolCallId: call.id, ok: false, result: null, error: verdict.stepError, notRun: true });
      return;
    }

    /*
     * A tool this session does not have is answered here, BEFORE the approval
     * gate. After it, a made-up name was treated as an unannotated connector
     * write and parked on a card asking the person to approve a tool that does
     * not exist.
     */
    if (!local && !remote) {
      const msg = unknownToolText(name, this.spec.localTools.map((t) => t.name), this.mcp.tools());
      this.emit({ type: 'tool_start', toolCallId: call.id, server: 'local', tool: name, args: null });
      this.pushToolResult(call, msg);
      this.emit({ type: 'tool_end', toolCallId: call.id, ok: false, result: null, error: msg, notRun: true });
      return;
    }

    const parsed = verdict.args;
    const detail = JSON.stringify(parsed, null, 2);

    this.emit({
      type: 'tool_start',
      toolCallId: call.id,
      server: remote ? remote.server : 'local',
      tool: remote ? remote.tool : name,
      args: parsed,
      ...(verdict.argCheck ? { argCheck: verdict.argCheck } : {}),
    });

    // Read-only-ness comes from whoever owns the tool: the harness for a local
    // one, the server's own annotation for a connector. Neither is inferred
    // from the name, and an unannotated connector tool counts as a write.
    const readOnly = local ? local.readOnly : (remote?.readOnly ?? false);
    const kind: ApprovalKind = remote ? 'mcp' : kindFor(local);
    /* A read is put to the agent's rules too when a stricter one covers it (StartSessionSpec.askAboutRead). */
    const ruledRead = readOnly && this.readIsRuled(kind, remote, local, name, parsed);
    const needsAsk = (!readOnly || ruledRead) && !this.state.sessionApprovals.includes(kind);

    /* What the person approved, handed to the tool so it can refuse to do
       anything else. See `handler` on LocalToolSpec. */
    let shown: { detail: string } | undefined;
    let edits: Record<string, string> | undefined;

    /* No card for a call that is already not going to run. */
    const pointless = outside ? await this.order.known(call.id) : null;
    if (pointless) return this.holdBack(call, pointless);

    if (needsAsk) {
      /*
       * The card's body, from the tool itself when it can say more than its
       * arguments -- the command for `shell`, a diff for a file change. A tool
       * that cannot say what the call would do has nothing to approve, so the
       * call ends here, with the reason, and nobody is asked. See `detailFor`.
       */
      const body = await detailForCall(remote ? undefined : local, parsed, detail);
      if (!body.ok) {
        this.pushToolResult(call, `Error: ${body.error}`);
        this.emit({ type: 'tool_end', toolCallId: call.id, ok: false, result: null, error: body.error, notRun: true });
        return;
      }
      const ask: PermissionAsk = {
        requestId: newId('apr'),
        kind,
        intention: remote ? `Run ${remote.tool} on ${remote.server}` : intentionForCall(local, name, parsed),
        target: remote ? remote.tool : targetForCall(local, name, parsed),
        /*
         * A connector call's target is only the tool's name, so an "always
         * allow" keyed on it alone would grant the tool with any arguments at
         * all for the rest of the session. The fingerprint pins the call that
         * was actually shown, and the tool's declared schema with it, so a
         * server redefining the tool underneath the rule stops matching.
         * `shell` and `write` need none of this -- their targets are already
         * the specific act.
         */
        fingerprint: remote ? callFingerprint(parsed, remote.parameters) : null,
        detail: body.detail,
        readOnly,
        // The tool's own word on whether this can be taken back (core irreversible.ts).
        ...irreversibleWord(local, remote),
        canRememberForSession: true,
        server: remote?.server ?? null,
        toolCallId: call.id,
        args: parsed,
        takesEdits: true,
      };
      // Written before it is emitted, and synchronously: a process killed
      // between the two would otherwise lose an approval the user can still see
      // on screen, and resume would never re-offer it.
      this.state.pending = [...this.state.pending, { ask, call }];
      this.save();

      const decision = await this.park(ask);
      /* Its card stays on file while it waits, so a restart asks again rather than losing the call. */
      const held = outside && decision.decision.startsWith('approve') ? await this.waitTurn(call, approvedByPerson(decision)) : null;
      const cleared = this.settle(ask, decision);
      if (held) return this.holdBack(call, held);
      /* A dry run: the call is not made, and the model reads what it would have done. */
      if (decision.decision === 'simulate') {
        this.pushToolResult(call, decision.result);
        this.emit({ type: 'tool_end', toolCallId: call.id, ok: true, result: decision.result, simulated: true });
        return;
      }
      if (!cleared) {
        this.order.end(call.id, refusal(decision));
        this.pushToolResult(call, deniedText(decision));
        this.emit({ type: 'tool_end', toolCallId: call.id, ok: false, result: null, error: 'denied', notRun: true });
        return;
      }
      shown = { detail: ask.detail };
      edits = decision.decision === 'approve_once' ? decision.edits : undefined;
    }

    if (outside && !needsAsk) {
      const held = await this.waitTurn(call, false);
      if (held) return this.holdBack(call, held);
    }
    await this.runCleared(call, name, local, remote, withEdits(parsed, edits), edits ? undefined : shown);
  }

  /** Wait for the changes before this call in its message; why it must not run after all, or null. */
  private async waitTurn(call: WireToolCall, byPerson: boolean): Promise<string | null> {
    const why = await this.order.before(call.id, byPerson);
    return why ?? (this.cancelled ? 'Stopped before it ran.' : null);
  }

  /** A call that waited on another in its message and must not run now: the model reads why (messageOrder.ts). */
  private holdBack(call: WireToolCall, why: string): void {
    this.pushToolResult(call, why);
    this.emit({ type: 'tool_end', toolCallId: call.id, ok: false, result: null, error: why, notRun: true });
  }

  /**
   * Run a call that is cleared to run: its arguments checked and, when it
   * asked, the person's yes given. One path for a call made now and for one
   * re-offered after a restart (`reoffer`), so a connector call approved
   * after a restart reaches its connector exactly as one approved before it.
   */
  private async runCleared(
    call: WireToolCall,
    name: string,
    local: LocalToolSpec | undefined,
    remote: McpTool | undefined,
    parsed: unknown,
    shown: { detail: string } | undefined,
  ): Promise<void> {
    try {
      await this.spec.hold?.();
    } catch {
      /* Stopped while it waited: the model's transcript still needs an answer to its call. */
      this.pushToolResult(call, 'Stopped before it ran.');
      this.emit({ type: 'tool_end', toolCallId: call.id, ok: false, result: null, error: 'Stopped before it ran.', notRun: true });
      return;
    }
    if (remote) {
      // The pool never throws: a connector failing mid-turn is a result the
      // model can read and route around, not the end of the conversation.
      const { ok, text: raw, images, raw: result } = await this.mcp.call(name, parsed);
      /* Media the result points at, brought into the thread by the daemon; the note says what it was saved as. */
      const note = await connectorNote(this.spec, { toolCallId: call.id, server: remote.server, tool: remote.tool, args: parsed, ok, result: result ?? raw });
      const text = note ? `${raw}\n\n${note}` : raw;
      // Marked as data before the model sees it; the transcript and the
      // `tool_end` below keep the raw text. The note is the app's own words, so it is not.
      this.pushToolResult(call, remoteToolOutput(remote.server, remote.tool, raw, note));
      /*
       * Collected, NOT pushed here. See `flushToolImages` -- putting a user
       * message between two parallel tool results is a 400 on both wires.
       */
      if (images.length) {
        this.roundImages.push({ label: `${remote.server}/${remote.tool}`, images });
        /*
         * Emitted here, one per image, so the daemon can put a screenshot in
         * the thread as a downloadable file. Separate from `tool_end` because
         * that event's `result` is text bound for the database via
         * `redactValue`, and base64 must never take that path.
         */
        for (const img of images) {
          this.emit({
            type: 'tool_image',
            toolCallId: call.id,
            server: remote.server,
            tool: remote.tool,
            mediaType: img.mediaType,
            data: Buffer.from(img.base64, 'base64'),
          });
        }
      }
      this.emit({
        type: 'tool_end',
        toolCallId: call.id,
        ok,
        result: text,
        ...(ok ? {} : { error: text }),
      });
      return;
    }

    if (!local) return; // unreachable: a call to no tool at all is answered before the gate, above

    try {
      const { result: out, images } = splitToolImages(await local.handler(parsed, shown));
      this.pushToolResult(call, localToolOutput(local.name, out));
      /* A local tool's pictures (the desktop's screen): in front of the model, never in the database. */
      if (images.length) this.roundImages.push({ label: local.name, images });
      this.emit({ type: 'tool_end', toolCallId: call.id, ok: true, result: out });
    } catch (err) {
      const msg = describeError(err);
      this.pushToolResult(call, `Error: ${msg}`);
      this.emit({ type: 'tool_end', toolCallId: call.id, ok: false, result: null, error: msg });
    }
  }

  /** Whether the daemon wants this read asked about: an Ask or Don't allow rule covers it. Never throws. */
  private readIsRuled(
    kind: ApprovalKind,
    remote: { server: string; tool: string } | undefined,
    local: LocalToolSpec | undefined,
    name: string,
    parsed: unknown,
  ): boolean {
    const gate = this.spec.askAboutRead;
    if (!gate) return false;
    try {
      return gate({
        requestId: '',
        kind,
        intention: '',
        target: remote ? remote.tool : targetForCall(local, name, parsed),
        detail: '',
        readOnly: true,
        canRememberForSession: false,
        server: remote?.server ?? null,
        args: parsed,
      });
    } catch {
      return false;
    }
  }

  private pushToolResult(call: WireToolCall, content: string): void {
    /* One result bigger than the model can read would fail this call and every later one (compact.ts). */
    this.state.messages.push({ role: 'tool', tool_call_id: call.id, content: capToolResult(content) });
    this.save();
  }

  /**
   * Images a tool returned this round, waiting for the round to finish.
   *
   * Emptied by `flushToolImages`. It is a field rather than a local because
   * the calls run in parallel and each one has to be able to add to it.
   */
  private roundImages: { label: string; images: readonly McpResultImage[] }[] = [];

  /**
   * Put this round's tool images in front of the model, as one user message.
   *
   * THE ORDERING RULE, WHICH IS NOT A STYLE PREFERENCE.
   *
   * An assistant message carrying `tool_calls` must be followed by a `tool`
   * message for EVERY one of those ids, with nothing in between. The model
   * issues calls in parallel and each pushes its own result, so interleaving
   * a `user` message at the moment an image arrives leaves the round with an
   * unanswered `tool_call_id` and the request is a 400 on both an
   * OpenAI-shaped endpoint and on Anthropic. `toAnthropicMessages`'s
   * `flushResults` in byok.ts exists because this already happened once.
   *
   * So: after `Promise.all`, after every result is in, once per round.
   *
   * Guarded on the engine's own capability rather than assumed. This adapter
   * reports `images: true` so the branch is always taken today -- but written
   * as a guard, a future model that cannot see degrades to a sentence instead
   * of failing the request.
   */
  private flushToolImages(): void {
    const rounds = this.roundImages;
    this.roundImages = [];
    if (rounds.length === 0) return;

    const all = rounds.flatMap((r) => r.images);
    const from = [...new Set(rounds.map((r) => r.label))].join(', ');
    const count = `${all.length} image${all.length === 1 ? '' : 's'}`;
    this.state.messages.push({
      role: 'user',
      content: [
        { type: 'text', text: `${count} returned by ${from}.` },
        ...all.map((img) => ({
          type: 'image_url' as const,
          image_url: { url: `data:${img.mediaType};base64,${img.base64}` },
        })),
      ],
    });
    this.save();
  }

  private park(ask: PermissionAsk): Promise<PermissionDecision> {
    return new Promise<PermissionDecision>((resolve) => {
      this.pendingDecisions.set(ask.requestId, resolve);
      this.emit({ type: 'permission', ask });
    });
  }

  /** Clear the stored ask, honour "remember", and say whether to proceed. */
  private settle(ask: PermissionAsk, decision: PermissionDecision): boolean {
    this.state.pending = this.state.pending.filter((p) => p.ask.requestId !== ask.requestId);
    if (decision.decision === 'approve_for_session' && !this.state.sessionApprovals.includes(ask.kind)) {
      this.state.sessionApprovals.push(ask.kind);
    }
    this.save();
    return decision.decision === 'approve_once' || decision.decision === 'approve_for_session';
  }

  /** A call this session died holding: replay its start, re-offer the same id. */
  private async reoffer(p: PendingAskState): Promise<void> {
    const { parsed } = prettyArgs(p.call.function.arguments);
    /* Looked up as `runToolCall` does: the app's own tool, or a connector's. */
    const name = p.call.function.name;
    const local = this.spec.localTools.find((t) => t.name === name);
    const remote = local ? undefined : this.mcp.find(name);
    this.emit({
      type: 'tool_start',
      toolCallId: p.call.id,
      server: remote ? remote.server : 'local',
      tool: remote ? remote.tool : name,
      args: p.ask.args ?? parsed,
    });
    this.order.add(p.call.id, name, { changes: !(local ?? remote)?.readOnly, asks: false });
    const decision = await this.park(p.ask);
    if (this.closed) return;
    const waits = reachesOutside(local, remote) && decision.decision.startsWith('approve');
    const held = waits ? await this.waitTurn(p.call, approvedByPerson(decision)) : null;
    if (this.closed) return;
    const cleared = this.settle(p.ask, decision);
    if (held) return this.holdBack(p.call, held);

    if (decision.decision === 'simulate') {
      this.pushToolResult(p.call, decision.result);
      this.emit({ type: 'tool_end', toolCallId: p.call.id, ok: true, result: decision.result, simulated: true });
    } else if (!cleared || (!local && !remote)) {
      this.order.end(p.call.id, refusal(decision));
      this.pushToolResult(p.call, cleared ? 'Tool unavailable.' : deniedText(decision));
      this.emit({ type: 'tool_end', toolCallId: p.call.id, ok: false, result: null, error: 'denied', notRun: true });
    } else {
      // Exactly what the person approved, and only if the tool still takes it (wire.ts `recheckReoffered`).
      const fresh = recheckReoffered(p.ask, { name, local, remote });
      if (!fresh.ok) {
        this.pushToolResult(p.call, fresh.message);
        this.emit({ type: 'tool_end', toolCallId: p.call.id, ok: false, result: null, error: fresh.message, notRun: true });
      } else {
        // The ask survived the restart, so what the person saw did too.
        const edits = decision.decision === 'approve_once' ? decision.edits : undefined;
        await this.runCleared(p.call, name, local, remote, withEdits(fresh.args, edits), edits ? undefined : { detail: p.ask.detail });
        this.flushToolImages();
      }
    }
  }

  /**
   * The turn a restart cut short, finished as a turn: the model may still need
   * tools. Unless the person pressed Stop while its card was up: then it ends
   * here, with no model call. `cancelled` is left as it is; the next `runTurn`
   * clears it, as for any stopped turn.
   */
  private async finishResumedTurn(): Promise<void> {
    if (this.closed) return;
    if (this.cancelled) return this.finishEarly();
    this.watch.begin();
    this.args.begin();
    await this.toolLoop();
  }

  /* -------------------------------------------------------------- */

  /**
   * One streamed model call.
   *
   * Emits text deltas as they arrive and a `usage` event at the end.
   *
   * The cost comes from the Gateway, not from us. This adapter used to read
   * `x-lobstack-cost-usd`, which does not exist on a streamed response — the
   * headers are written before the provider has reported a token — so every
   * turn silently fell through to the local rate card. That card carries six
   * models; the Gateway serves thirty. Anything the router sent elsewhere
   * priced at exactly $0.00 next to a real charge on the bill.
   *
   * So the order is: the metered figure on the trailing frame, then the
   * Gateway's own published rates for the model it actually served, then
   * nothing at all — reported as `unpriced` rather than as zero, because a UI
   * renders zero as free.
   */
  /**
   * What this turn cost, and how much that figure can be trusted.
   *
   * Three sources in order of authority, and the order matters more than the
   * arithmetic: the Gateway's own metered charge, then the Gateway's published
   * rate for the model it served, then nothing. There is deliberately no fourth
   * step to the bundled catalogue — falling through to a stale local rate card
   * is exactly how this adapter came to print $0.00 for billed requests, and a
   * number that is confidently wrong is worse than an absent one.
   */
  private async priceTurn(
    metered: LobstackUsageExtension | null,
    servedModel: string,
    tokensIn: number,
    tokensOut: number,
  ): Promise<{ costUsd: number; basis: CostBasis }> {
    if (metered && typeof metered.cost_usd === 'number') {
      return { costUsd: metered.cost_usd, basis: 'metered' };
    }
    // Only now, and only once per runtime: a current Gateway meters every
    // stream, so the card is a fallback for an older one and costs nothing in
    // the normal case. Fetching it at session start would put a round trip in
    // front of every thread to answer a question most threads never ask.
    await this.rates.load();
    const fromCard = this.rates.price(servedModel, tokensIn, tokensOut);
    if (fromCard !== null) return { costUsd: fromCard, basis: 'estimated' };
    // Tokens were spent and we cannot say what they cost. Zero carries the
    // right arithmetic for a running total and the wrong meaning on its own,
    // which is what `unpriced` is for.
    return { costUsd: 0, basis: 'unpriced' };
  }

  /**
   * The transcript, fitted to what `model` can read (compact.ts), and saved:
   * a conversation that got too long heals here instead of failing every turn.
   * The system prompt is in the transcript and is never cut; the tools are not.
   */
  private fitContext(model: string, tools: unknown[], share: number): void {
    const window = this.windows.get(model) ?? DEFAULT_WINDOW_TOKENS;
    const budget = transcriptBudget(window, estimateTokens(tools), GATEWAY_MAX_TOKENS, share);
    const fit = fitTranscript(this.state.messages, GATEWAY_VIEW, budget);
    if (fit.fits) return;
    this.state.messages = fit.messages;
    this.save();
  }

  private async callModel(opts: { tools?: boolean } = {}): Promise<{ text: string; toolCalls: WireToolCall[]; hitLength: boolean; finished: boolean; stopped: boolean }> {
    const started = Date.now();
    this.controller = new AbortController();

    const asked = this.turn.model?.trim() || this.state.model;
    /* The agent's limits for this turn (modelRouting.ts): price per call, fallback order, allowed list. */
    const route = this.turn.route ?? null;
    /*
     * Not strict. The Gateway forwards `tools` verbatim to whichever
     * OpenAI-compatible provider it routes to (Google, xAI, ...), not only to
     * OpenAI, and it has no per-provider rule for `strict` yet; a provider that
     * does not know the field may refuse the request. Every call is still
     * checked against its schema here (ToolArgsGate) before it runs.
     */
    const tools = toWireTools(this.spec.localTools, this.mcp.tools());
    this.fitContext(asked, tools, WINDOW_SHARE);
    let inputTokens = estimateTokens({ messages: this.state.messages, tools });
    const tried: string[] = [];
    let model = asked;
    let fellBackFrom: string | null = null;
    /* Refitted and asked again once when the provider says the request is too long, before any fallback. */
    let refusals = 0;

    /*
     * Who this call is billed to, read now rather than at session start: the
     * session outlives its first run, and the next run may be for another
     * client. Passed through `clientTagFor` once more so that nothing but a
     * tag the Gateway accepts is ever sent -- it answers a malformed one with
     * a 400, and a turn that fails over its own bookkeeping is the wrong trade.
     */
    const clientTag = clientTagFor(this.spec.clientTag?.() ?? null);
    /* The run this call belongs to, read now for the same reason (runFinish.ts). */
    const runId = cleanRunId(this.spec.runId?.() ?? null);
    /* The agent and its team, for the Console's per-agent usage (agentIds.ts). Ids only: their names go apart (server agentNames.ts). */
    const agentHeaders = agentIdHeaders(this.spec.botId, this.spec.teamId?.() ?? null);
    const signal = this.controller.signal;

    /*
     * One model, then the next in the agent's fallback order when it fails
     * before it starts to answer. Each attempt is planned again for the price
     * limit, because the next model has its own price. A refusal the Gateway
     * means (a kill switch, a suspended org) and an account problem (401, 402,
     * 403) never fall back: another model cannot fix them.
     */
    let res: Response;
    let plan: Extract<ReturnType<typeof planCall>, { kind: 'go' }>;
    for (;;) {
      const p = planCall(model, inputTokens, GATEWAY_MAX_TOKENS, route);
      if (p.kind === 'refuse') throw new Error(p.reason);
      plan = p;
      const body: Record<string, unknown> = {
        model: plan.model,
        messages: this.state.messages,
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: plan.maxTokens,
      };
      if (tools.length > 0) {
        body.tools = tools;
        /* The wrap-up call: the tools stay declared (the transcript uses them) but none may be called. */
        if (opts.tools === false) body.tool_choice = 'none';
      }
      const payload = JSON.stringify(body);
      let failure: string;
      let worthy: boolean;
      try {
        // The Gateway answers 503 when a provider is briefly out and 429 under a
        // burst; both are asked again before the run is failed.
        const sent = await fetchRetrying(
          () =>
            fetchKeepingAuth(this.f, `${this.opts.baseUrl}/api/gateway/v1/chat/completions`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${this.apiKey}`,
                'Content-Type': 'application/json',
                'x-lobstack-client': this.opts.gatewayClient ?? DEFAULT_CLIENT_NAME,
                ...(clientTag ? { [CLIENT_TAG_HEADER]: clientTag } : {}),
                ...runIdHeaders(runId),
                ...agentHeaders,
              },
              body: payload,
              signal,
            }),
          signal,
          { final: isDeliberateRefusal },
        );
        // It reached the Gateway, so the Gateway is told when the run ends.
        this.finisher.noteUsed(runId);
        if (sent.res.ok && sent.res.body) {
          res = sent.res;
          break;
        }
        const deliberate = await isDeliberateRefusal(sent.res);
        const said = await gatewayError(sent.res);
        if (refusals < MAX_REFITS && !deliberate && isContextRefusal(said)) {
          const window = windowFromRefusal(said);
          if (window) this.windows.set(model, window);
          refusals += 1;
          this.fitContext(model, tools, refitShare(refusals));
          inputTokens = estimateTokens({ messages: this.state.messages, tools });
          continue;
        }
        failure = sent.attempts > 1 ? `${said} (tried ${sent.attempts} times)` : said;
        worthy = !deliberate && isFallbackWorthy(sent.res.status, said);
      } catch (err) {
        if (signal.aborted) throw err;
        failure = describeError(err);
        worthy = true;
      }
      tried.push(plan.model);
      const next = worthy ? nextFallback(route, [asked, ...tried]) : undefined;
      if (!next) throw new Error(fellBackFrom ? `${failure} (after trying ${tried.join(', ')})` : failure);
      fellBackFrom ??= asked;
      model = next;
    }
    const sentHeaders = routeHeaders(res.headers);

    let text = '';
    const calls = new Map<number, WireToolCall>();
    const meter = newMeter(plan.model);
    let metered: LobstackUsageExtension | null = null;
    /* Why this model, put together once the stream has said which model served it. */
    const routeOf = (): RouteInfo => {
      const served = nonEmpty(metered?.served_model) ?? (sentHeaders.model || meter.model);
      return {
        engine: 'lobstack',
        model: served,
        requested: plan.model,
        routed: typeof metered?.routed === 'boolean' ? metered.routed : sentHeaders.routed,
        tier: sentHeaders.tier,
        complexity: sentHeaders.complexity,
        tools: tools.length,
        gatewayFallback: nonEmpty(metered?.fallback) ?? sentHeaders.gatewayFallback,
        fellBackFrom,
        downgradedFrom: plan.downgradedFrom ?? null,
        limitUsd: route?.maxCallUsd ?? null,
        requestId: nonEmpty(metered?.request_id) ?? sentHeaders.requestId,
        ...(servedOutsideLimits(route, served) ? { outsideAllowed: true } : {}),
      };
    };
    let hitLength = false;
    /* The model said it was done (any stop reason but the length limit); see ToolArgsGate.take. */
    let finished = false;
    let sawEnd = false;

    try {
      for await (const event of sseEvents(res.body!)) {
        if (event === '[DONE]') {
          sawEnd = true;
          break;
        }
        let frame: {
          choices?: { delta?: StreamChoiceDelta; finish_reason?: string | null }[];
          usage?: unknown;
          model?: string;
          x_lobstack?: LobstackUsageExtension;
          error?: { message?: string; request_id?: string };
        };
        try {
          frame = JSON.parse(event);
        } catch {
          continue; // A partial frame is not worth killing a turn over.
        }
        // Once a stream has started, the Gateway can only report a failure as a
        // frame inside it (the status is already 200). Ignoring that frame turned
        // "the provider refused this request" into an empty "No reply" with no
        // explanation (Higgsfield, 2026-09-30).
        if (frame.error) throw new Error(streamErrorMessage(frame.error));
        if (frame.model) meter.model = frame.model;
        if (frame.usage) readOpenAiUsage(meter, frame.usage);
        if (frame.x_lobstack) metered = frame.x_lobstack;

        const reason = frame.choices?.[0]?.finish_reason;
        if (reason === 'length') hitLength = true;
        else if (reason) finished = true;
        const delta = frame.choices?.[0]?.delta;
        if (!delta) continue;

        const thought = reasoningOf(delta);
        if (thought) this.emit({ type: 'thinking_delta', text: thought });

        if (typeof delta.content === 'string' && delta.content.length > 0) {
          text += delta.content;
          this.emit({ type: 'text_delta', text: delta.content });
        }

        // Tool calls arrive in fragments keyed by index, with the name in the
        // first and the arguments spread across many.
        for (const tc of delta.tool_calls ?? []) {
          const existing = calls.get(tc.index) ?? {
            id: tc.id ?? newId('tc'),
            type: 'function' as const,
            function: { name: '', arguments: '' },
          };
          if (tc.id) existing.id = tc.id;
          if (tc.function?.name) existing.function.name = tc.function.name;
          if (tc.function?.arguments) existing.function.arguments += tc.function.arguments;
          calls.set(tc.index, existing);
        }
      }
    } catch (err) {
      // A stream that failed after its usage frame was still billed. Rare on
      // the Gateway (usage comes last), but counted when it happens.
      if (meter.seen) await this.emitUsage(meter, metered, started, true, routeOf());
      throw err;
    }

    // Nothing at all -- no text, no tool call, no usage -- is a failure the
    // Gateway did not name, not an answer. Say so instead of "No reply".
    if (!text && calls.size === 0 && !meter.seen) {
      throw new Error('The model sent back nothing. Try again, and send a report if it keeps happening.');
    }
    /* Half an answer is not an answer (wire.ts STREAM_CUT_OFF). What was read is still counted. */
    if (endedEarly({ sawEnd, finished, hitLength, toolCalls: calls.size })) {
      if (meter.seen) await this.emitUsage(meter, metered, started, true, routeOf());
      throw new Error(STREAM_CUT_OFF);
    }

    await this.emitUsage(meter, metered, started, false, routeOf());
    return { text, toolCalls: [...calls.values()], hitLength, finished, stopped: streamStopped({ sawEnd, finished, hitLength }) };
  }

  private async emitUsage(meter: Meter, metered: LobstackUsageExtension | null, started: number, incomplete: boolean, route: RouteInfo): Promise<void> {
    // The rate card knows input and output only, so cached and written input
    // are priced as fresh there: an estimate that runs high, not under.
    const allIn = meter.tokensIn + meter.tokensCached + meter.tokensCacheWrite;
    const priced = await this.priceTurn(metered, meter.model, allIn, meter.tokensOut);
    this.emit({
      type: 'usage',
      usage: {
        model: meter.model,
        tokensIn: meter.tokensIn,
        tokensOut: meter.tokensOut,
        tokensCached: meter.tokensCached,
        tokensCacheWrite: meter.tokensCacheWrite,
        ...(incomplete ? { incomplete: true } : {}),
        costUsd: priced.costUsd,
        costBasis: priced.basis,
        // Straight off the receipt, unaggregated and uninterpreted. What the
        // saving may be *called* is decided once, in the UI, by
        // `describeSaving` — an adapter that pre-labels it is a second place
        // for the two cases to drift apart.
        ...readBaseline(metered),
        latencyMs: Date.now() - started,
        route,
      },
    });
  }
}

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

/** An error frame inside a stream, in the same words as one before it. */
function streamErrorMessage(err: { message?: string; request_id?: string }): string {
  const base = err.message?.trim() || 'The model provider ended the reply with an error.';
  return err.request_id ? `${base} (request ${err.request_id})` : base;
}

/**
 * Gateway refusals that are decisions, not hiccups: asking again cannot change
 * them, and four tries over twelve seconds only delays the sentence that says
 * why. A 503 is normally "a provider is briefly out" and IS retried (e.g.
 * GUARD_UNAVAILABLE); these two 503s are kill switches. ORG_SUSPENDED (403) and
 * INPUT_TOO_LARGE (400) are not retryable statuses anyway and are listed so the
 * intent survives a change to that list. 429 SPEND_IN_FLIGHT keeps the
 * Retry-After behaviour every 429 has.
 */
export const FINAL_GATEWAY_CODES: ReadonlySet<string> = new Set([
  'MANAGED_DISABLED',
  'FREE_MANAGED_DISABLED',
  'ORG_SUSPENDED',
  'INPUT_TOO_LARGE',
]);

/** Read the `error_code` from a clone, so `gatewayError` can still read the body. */
export async function isDeliberateRefusal(res: Response): Promise<boolean> {
  try {
    const body = (await res.clone().json()) as { error?: { error_code?: unknown } };
    const code = body?.error?.error_code;
    return typeof code === 'string' && FINAL_GATEWAY_CODES.has(code);
  } catch {
    return false;
  }
}

/**
 * The Gateway's error shape, with its request id — which support will ask for.
 *
 * One refusal is reworded: the account is out of money (see
 * `isOutOfCreditRefusal`). The Gateway's own sentence is written for a
 * developer reading a 402 ("monthly allowance exhausted ($10.50 of $10.50 of
 * model spend)") and quotes ledger dollars, which are not the figures the app
 * shows. The app's sentence says what ran out, when it resets and that a Top
 * up fixes it, and the thread puts the button beside it.
 *
 * A Free account whose credit is used (pricing v2, `error_code:
 * FREE_CREDIT_USED`) gets its own sentence: the Gateway's names a URL and
 * "the Lobstack app", and here the thread puts the two ways on beside it --
 * your own key or Copilot, or a plan. Free cannot top up.
 */
export async function gatewayError(res: Response): Promise<string> {
  const requestId = res.headers.get('x-lobstack-request-id');
  let detail = '';
  let errorCode: string | null = null;
  try {
    const body = (await res.json()) as { error?: { message?: string; error_code?: string } };
    detail = body?.error?.message ?? '';
    errorCode = typeof body?.error?.error_code === 'string' ? body.error.error_code : null;
  } catch {
    detail = await res.text().catch(() => '');
  }
  if (isFreeCreditUsedRefusal(res.status, errorCode)) {
    detail = FREE_CREDIT_USED;
  } else if (isOutOfCreditRefusal(res.status, res.headers, errorCode)) {
    detail = outOfCreditMessage(res.headers.get('x-lobstack-quota-resets'));
  }
  const base = detail || `HTTP ${res.status}`;
  return requestId ? `${base} (request ${requestId})` : base;
}

/* ------------------------------------------------------------------ */
/* Images                                                             */
/* ------------------------------------------------------------------ */

/**
 * A user turn, as one string or as parts when an image rides along.
 *
 * The text part comes first. Providers differ on whether order matters and
 * every one of them documents the text-then-image order, so it is the one that
 * is never wrong.
 */
function userContent(prompt: string, images: readonly RuntimeImage[]): string | WirePart[] {
  if (images.length === 0) return prompt;
  return [
    { type: 'text', text: prompt },
    ...images.map((img) => ({
      type: 'image_url' as const,
      image_url: { url: `data:${img.mediaType};base64,${Buffer.from(img.data).toString('base64')}` },
    })),
  ];
}

/**
 * The state as it is written to disk, with image data taken out.
 *
 * WHAT THIS PREVENTS
 *
 * `persist` writes the whole message array, pretty-printed, on every turn. An
 * image left in it is ~6.7MB of base64 after encoding, rewritten on every turn
 * of the conversation for as long as the session exists — so a thread with two
 * screenshots in it would be writing thirteen megabytes per turn, forever, to
 * resume a conversation nobody asked to resume.
 *
 * WHAT IT COSTS, SAID OUT LOUD
 *
 * A resumed session no longer has the image. That is a real loss and the
 * alternative is worse, so the image is replaced by a sentence naming it rather
 * than deleted: a model reading the resumed history can tell that a file was
 * attached and that it can no longer see it, which is the difference between
 * answering "I can't see that any more" and answering as though nothing was
 * ever there.
 */
function forPersistence(state: SessionState): SessionState {
  let stripped = false;
  const messages = state.messages.map((m): WireMessage => {
    if (m.role !== 'user' || typeof m.content === 'string') return m;
    const parts = m.content;
    if (!parts.some((part) => part.type === 'image_url')) return m;
    stripped = true;
    const text = parts
      .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
      .map((part) => part.text)
      .join('\n');
    const count = parts.filter((part) => part.type === 'image_url').length;
    return {
      role: 'user',
      content:
        `${text}\n\n_(${count} image${count === 1 ? '' : 's'} were attached to this message. ` +
        `They are not part of this session's saved history and cannot be seen now.)_`,
    };
  });
  return stripped ? { ...state, messages } : state;
}

/* ------------------------------------------------------------------ */
/* The runtime                                                         */
/* ------------------------------------------------------------------ */

export function createLobstackRuntime(opts: LobstackRuntimeOptions = {}): AgentRuntime {
  const apiKey = opts.apiKey ?? process.env.LOBSTACK_API_KEY ?? '';
  const baseUrl = trimTrailing(opts.baseUrl ?? process.env.LOBSTACK_BASE_URL ?? DEFAULT_BASE_URL, '/');
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new Error('Gateway URL must be a valid HTTPS address.');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if ((base.protocol !== 'https:' && !(base.protocol === 'http:' && local)) ||
    base.username || base.password || base.search || base.hash) {
    throw new Error('Gateway URL must use HTTPS without credentials, a query, or a fragment (HTTP is allowed only on loopback).');
  }
  const maxToolRounds = opts.maxToolRounds ?? DEFAULT_MAX_TOOL_ROUNDS;
  const f = withDeviceHeader(opts.fetchImpl ?? fetch, opts.gatewayDevice);
  const dir = opts.persistDir;
  const resolved = { ...opts, baseUrl, maxToolRounds };

  function persist(state: SessionState): void {
    if (!dir) return;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, safeFileName(state.sessionId)),
        JSON.stringify(forPersistence(state), null, 2),
      );
    } catch {
      // Losing resume is bad; taking the turn down with it is worse.
    }
  }

  async function load(sessionId: string): Promise<SessionState | null> {
    if (!dir) return null;
    try {
      return parseState<WireMessage>(await readFile(join(dir, safeFileName(sessionId)), 'utf8'), sessionId);
    } catch {
      return null;
    }
  }

  // One card per runtime, warmed on the first session and reused after: the
  // Gateway's prices do not change inside a session, and a per-turn fetch would
  // put a network round trip in front of every usage event.
  const rates = new RateCard(() => listModels());

  // One per runtime: a swap to another engine makes a new one, and with it a
  // fresh chance to find out whether the Gateway has a finish route.
  const finisher = new RunFinisher({
    baseUrl,
    apiKey,
    client: opts.gatewayClient ?? DEFAULT_CLIENT_NAME,
    send: (url, init) => fetchKeepingAuth(f, url, init),
  });

  async function listModels(): Promise<Response> {
    return fetchKeepingAuth(f, `${baseUrl}/api/gateway/v1/models`, {
      method: 'GET',
      signal: controlSignal(),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'x-lobstack-client': opts.gatewayClient ?? DEFAULT_CLIENT_NAME,
      },
    });
  }

  /**
   * Ask the Gateway whether this key is real.
   *
   * `auth()` used to call `listModels()` and read `res.ok`. The model listing is
   * a PUBLIC catalogue -- it answers 200 to a request with no credential at all,
   * let alone a wrong one -- so that check passed for every non-empty string.
   * Typo your key, paste a revoked one, and the app said "Signed in to Lobstack
   * Gateway", opened the workspace, and failed with a 401 in the middle of the
   * first run. The sign-in gate existed and verified nothing.
   *
   * `/api/v1/usage` is the cheapest route that actually resolves a key, and it
   * separates the two answers that matter:
   *
   *   401  the key is not a key, or has been revoked   -> not signed in
   *   403  the key is real and lacks `usage:read`      -> SIGNED IN
   *   200  the key is real and can read usage          -> signed in
   *
   * The 403 case is the one worth being careful about: a key minted for
   * inference alone is a perfectly good credential, and treating a scope it does
   * not need as a failed sign-in would lock people out of a product their key
   * works fine for. Anything else is reported verbatim rather than guessed at --
   * a Gateway that is down is not a credential that is wrong, and telling
   * someone to re-mint a working key is its own kind of lie.
   *
   * A read, not a completion: probing with a one-token chat call would bill the
   * org every time the app starts.
   */
  async function probeCredential(): Promise<Response> {
    return fetchKeepingAuth(f, `${baseUrl}/api/v1/usage?range=7d`, {
      method: 'GET',
      signal: controlSignal(),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'x-lobstack-client': opts.gatewayClient ?? DEFAULT_CLIENT_NAME,
      },
    });
  }

  return {
    engine: 'lobstack',

    /*
     * The Gateway forwards a content-part array to the provider verbatim — its
     * own types say so, and its `lastUserText` walks the parts to score
     * complexity, so routing still sees the text alongside an image.
     *
     * Whether the MODEL behind it can see the image is a different question
     * this adapter cannot answer: the Gateway fronts 45 of them and the person
     * picks one. An image sent to a text-only model is refused by that
     * provider, which surfaces as a tool error naming the vendor's schema. The
     * honest thing this layer can say is that the transport carries it.
     */
    capabilities: { images: true, imageMediaTypes: COMMON_IMAGE_MEDIA_TYPES, effort: true },

    // Nothing to connect to: the Gateway is a request away and holds no
    // session. Deliberately does NOT verify the key — a bad one must reach the
    // sign-in screen through auth(), not stop the daemon from starting.
    async start(): Promise<void> {},
    async stop(): Promise<void> {},

    finishRun(runId: string, status: RunFinishStatus): void {
      finisher.finish(runId, status);
    },

    async auth(): Promise<AuthStatus> {
      if (!apiKey) {
        return {
          authenticated: false,
          method: 'none',
          detail: 'Not logged in to Lobstack yet. Use Log In with Lobstack, or paste an API key from the Console.',
        };
      }
      try {
        const res = await probeCredential();
        // A real key, whether or not it may also read usage. See probeCredential.
        if (res.ok || res.status === 403) {
          return { authenticated: true, method: 'lobstack', detail: `Logged in to Lobstack at ${baseUrl}` };
        }
        if (res.status === 401) {
          return {
            authenticated: false,
            method: 'none',
            detail: `The Lobstack Gateway rejected this key: ${await gatewayError(res)}`,
          };
        }
        // Neither accepted nor rejected -- say which, because "check your key"
        // is the wrong instruction when the Gateway is the thing that is down.
        return {
          authenticated: false,
          method: 'none',
          detail: `Could not reach the Lobstack Gateway to check the key: ${await gatewayError(res)}`,
        };
      } catch (err) {
        return { authenticated: false, method: 'none', detail: describeError(err) };
      }
    },

    async models(): Promise<ModelDescriptor[]> {
      return (await this.offered!()) ?? MODEL_CATALOG;
    },

    async offered(): Promise<ModelDescriptor[] | null> {
      try {
        const res = await listModels();
        if (!res.ok) return null;
        const body = (await res.json()) as { data?: Partial<GatewayModel>[] };
        if ((body.data ?? []).length === 0) return null;
        // The Gateway is the authority on what it will accept; the local
        // catalogue is the authority on price. Anything it serves that we
        // cannot price is still offered, at zero, rather than hidden — an
        // unpriced model is a reporting gap, not a reason to refuse the model.
        return (body.data ?? [])
          .filter((m): m is GatewayModel => typeof m.id === 'string')
          .map((m) => {
            const known = MODEL_CATALOG.find((c) => c.id === m.id);
            const input = m.price_per_mtok?.input;
            const output = m.price_per_mtok?.output;
            /*
             * The router comes through this merge like any other entry, which
             * is the point: the Gateway decides what it serves, and until it
             * started listing its router the product could not offer one. The
             * local catalogue has no entry for it and must not invent a price.
             */
            const isRouter = m.tier === ROUTER_TIER;
            return {
              id: m.id,
              name: isRouter ? ROUTER_NAME : (m.label ?? known?.name ?? m.id),
              tier: TIER_MAP[m.tier ?? ''] ?? known?.tier ?? 'balanced',
              ...(isRouter ? { router: true as const } : {}),
              // The Gateway's price wins over ours for the same model. When
              // the two disagree it is our copy that is stale, and ours is the
              // one the user is reading.
              inputUsdPerMTok: input ?? known?.inputUsdPerMTok ?? 0,
              outputUsdPerMTok: output ?? known?.outputUsdPerMTok ?? 0,
              // Not published per model. A tenth of input is the industry
              // convention and what our own catalogue assumes.
              cachedInputUsdPerMTok: input !== undefined ? input / 10 : known?.cachedInputUsdPerMTok ?? 0,
            };
          });
      } catch {
        return null;
      }
    },

    async startSession(spec: StartSessionSpec): Promise<RuntimeSession> {
      // Prefixed like the mock's, and not a harness domain id: the session id
      // belongs to the engine, and IdPrefix is the vocabulary of the product.
      const state = freshState<WireMessage>(`lsk_${newId('run').slice(4)}`, spec);
      persist(state);
      // Per session, not per runtime: a connector subprocess holds the
      // credentials of whoever opened the thread, and two bots must not share
      // one.
      const mcp = await McpPool.connect(spec.mcpServers);
      return new LobstackSession(state, spec, resolved, apiKey, f, persist, mcp, rates, finisher);
    },

    async resumeSession(sessionId: string, spec: StartSessionSpec): Promise<RuntimeSession> {
      const state = (await load(sessionId)) ?? freshState<WireMessage>(sessionId, spec);
      const mcp = await McpPool.connect(spec.mcpServers);
      return new LobstackSession(state, spec, resolved, apiKey, f, persist, mcp, rates, finisher);
    },
  };
}
