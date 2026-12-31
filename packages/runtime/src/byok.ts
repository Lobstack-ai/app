/**
 * The bring-your-own-key adapter.
 *
 * The third engine, and the only one with no seller in the middle. `copilot`
 * spends a GitHub subscription; `lobstack` spends a Lobstack org's balance and
 * is metered by it. This one takes a key the user minted at a model vendor and
 * talks to that vendor directly, so the request never touches our infrastructure
 * and neither does the charge.
 *
 * WHAT THAT COSTS US, AND WHY IT IS STILL WORTH HAVING
 *
 * We never see a receipt. The vendor bills the user on their own invoice, at
 * whatever rate their account is on, and nothing in this process can observe
 * that number. So every figure this adapter reports is arithmetic over the
 * tokens the vendor admitted to and a rate card bundled in `@harness/core` —
 * which is to say `estimated` at best and `unpriced` when the model is not in
 * that card. A BYOK usage event may never be `metered`; see `priceTurn`.
 *
 * What it buys is the person who already pays Anthropic or OpenAI and is not
 * going to route their traffic through a third party to try a desktop app.
 *
 * TWO WIRE FORMATS, ONE ADAPTER
 *
 * `vendor: 'openai'` is Chat Completions, which is the lingua franca: with a
 * custom `baseUrl` the same code path reaches Azure, OpenRouter, Together,
 * Fireworks, a local Ollama or an LM Studio server. Nothing below is
 * specific to OpenAI the company, which is why it is spelled "OpenAI-compatible"
 * throughout.
 *
 * `vendor: 'xai'` and `vendor: 'gemini'` are named presets on that same wire:
 * their own host, API root, key variable and key page, nothing else.
 *
 * `vendor: 'anthropic'` is the Messages API, natively. There is a
 * compatibility shim on the vendor's side that would have let this file pretend
 * everything is Chat Completions, and it was not used: that shim is a lossy
 * translation maintained by someone else, and the things it loses — the cache
 * token split, the real stop reason, the streaming tool-input format — are
 * exactly the things this adapter has to report honestly. Translating both
 * directions here is fifty lines and keeps the cost line truthful.
 *
 * Both paths normalise onto the same `RuntimeEvent` stream, so nothing above
 * `AgentRuntime` can tell which one ran.
 */

import { approvedByPerson, MessageOrder, reachesOutside, refusal } from './messageOrder.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { McpPool, type McpTool } from './mcp.js';
import { WayError } from './acpPlans.js';
import { describeRefusal, fetchRetrying, retryAfterMs } from './retry.js';
import { newMeter, readAnthropicUsage, readOpenAiUsage, type Meter } from './meter.js';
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
import { LOCAL_MAX_TOKENS, agentsOf, compactWireTool, findToolsSpec, foundTools, isLoopbackUrl, needOf, pickTools, recoverTextToolCalls, samplingFor, type ToolCard } from './localTuning.js';
import {
  DEFAULT_WINDOW_TOKENS,
  MAX_REFITS,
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
  MODEL_CATALOG,
  estimateCostUsd,
  findModel,
  newId,
  type AgentRuntime,
  type ApprovalKind,
  COMMON_IMAGE_MEDIA_TYPES,
  type AuthStatus,
  type RuntimeImage,
  type TurnOptions,
  anthropicSupportsThinking,
  ANTHROPIC_THINKING_BUDGET,
  ANTHROPIC_THINKING_MAX_TOKENS,
  type CostBasis,
  type LocalToolSpec,
  type ModelDescriptor,
  type PermissionAsk,
  type PermissionDecision,
  type RuntimeEvent,
  type RuntimeEventHandler,
  type RuntimeSession,
  type StartSessionSpec,
  splitToolImages,
  estimateTokens,
  isFallbackWorthy,
  nextFallback,
  planCall,
  TOOL_FAMILIES,
  trimTrailing,
  type RouteInfo,
  withEdits,
  type CallRoute,
  type WayStop,
} from '@harness/core';

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

/**
 * Which vendor's defaults to use. Only `anthropic` changes the wire format;
 * the rest speak Chat Completions, and `openai` plus a `baseUrl` is how every
 * other OpenAI-compatible endpoint is reached.
 */
export type ByokVendor = 'openai' | 'anthropic' | 'xai' | 'gemini';

export interface ByokRuntimeOptions {
  /** The user's own key. Falls back to BYOK_API_KEY, then the vendor's own variable. */
  apiKey?: string;
  /** Wire format. Defaults to BYOK_VENDOR, then `openai`. */
  vendor?: ByokVendor;
  /** Empty means the vendor default. Set it for Azure, OpenRouter, Ollama, LM Studio. */
  baseUrl?: string;
  /** Where session transcripts are kept, so a thread survives a restart. */
  persistDir?: string;
  clientName?: string;
  /** Stop a runaway loop. Each round trip is one model call, on the user's bill. */
  maxToolRounds?: number;
  /** Test seam. */
  fetchImpl?: typeof fetch;
  /** A host that speaks this wire under its own name and rules (Mistral, OpenRouter). */
  host?: ByokHost;
}

/** What an OpenAI-compatible host needs that OpenAI does not. */
export interface ByokHost {
  /** Who it is, in the words a person reads. */
  label: string;
  /** `baseUrl` is the whole address already, so nothing is added to it (`https://api.z.ai/api/paas/v4`). */
  exact?: boolean;
  /** The key as it is now, for a log in whose key is changed for a new one while a job runs. Null: the one it was made with. */
  key?: () => string | null;
  /** Added to every request: OpenRouter's provider rules. Read per call. */
  body?: () => Record<string, unknown>;
  /**
   * Asked before each call: what may still be spent, and the model's price.
   * A call that could go past it is made shorter, or not made at all.
   */
  budget?: (model: string) => { leftUsd: number; price: { in: number; out: number } | null; resetsAt: string | null } | null;
  /** Set aside what a call could cost while it runs, so two at once can't both spend the last of it. Returns how to let go. */
  hold?: (usd: number) => () => void;
  /** What the call cost, when the host says (OpenRouter's `usage.cost`), else what was estimated. */
  spent?: (usd: number) => void;
}

interface VendorProfile {
  label: string;
  baseUrl: string;
  /** Appended to the base URL unless the pasted URL already ends with it. */
  apiPath: string;
  envKey: string;
  keysAt: string;
}

const VENDORS: Record<ByokVendor, VendorProfile> = {
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com',
    apiPath: '/v1',
    envKey: 'OPENAI_API_KEY',
    keysAt: 'your provider\'s dashboard',
  },
  anthropic: {
    label: 'Anthropic',
    baseUrl: 'https://api.anthropic.com',
    apiPath: '/v1',
    envKey: 'ANTHROPIC_API_KEY',
    keysAt: 'console.anthropic.com',
  },
  xai: {
    label: 'xAI',
    baseUrl: 'https://api.x.ai',
    apiPath: '/v1',
    envKey: 'XAI_API_KEY',
    keysAt: 'console.x.ai',
  },
  gemini: {
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    // Gemini's OpenAI-compatible surface is not under /v1.
    apiPath: '/v1beta/openai',
    envKey: 'GEMINI_API_KEY',
    keysAt: 'aistudio.google.com/apikey',
  },
};

/** Where each vendor's key goes when no base URL is set. Exported for the key-to-host binding in providers.ts. */
export const VENDOR_BASE_URL = Object.fromEntries(
  Object.entries(VENDORS).map(([vendor, profile]) => [vendor, profile.baseUrl]),
) as Record<ByokVendor, string>;

function isVendor(v: unknown): v is ByokVendor {
  return typeof v === 'string' && Object.hasOwn(VENDORS, v);
}

const DEFAULT_CLIENT_NAME = 'lobstack-app';

/**
 * The version of the Messages API this file was written against.
 *
 * Anthropic pins breaking changes behind this header rather than a URL path, so
 * omitting it is not "latest" — it is a 400. Bumping it is a deliberate act that
 * means re-reading the stream handling below.
 */
const ANTHROPIC_VERSION = '2023-06-01';

/**
 * `max_tokens` is required on every Messages request, and there is no "as many
 * as the model will give" value to send.
 *
 * 8192 is chosen to be larger than any answer a chat turn in this product
 * actually produces while still being inside the output ceiling of every
 * current Claude model, including the smaller ones. A number picked to match
 * one model's ceiling would 400 the day someone selects a different model; a
 * number picked small would silently truncate a long answer, which is the worse
 * failure because it looks like the model stopping rather than us cutting it off.
 */
const ANTHROPIC_MAX_TOKENS = 8192;

/* ------------------------------------------------------------------ */
/* The transcript                                                      */
/* ------------------------------------------------------------------ */

/**
 * One turn of the conversation, in neither vendor's shape.
 *
 * Kept engine-neutral and translated at the edge because the two formats
 * disagree about the parts that matter: Chat Completions carries a tool result
 * as its own `tool` role, the Messages API carries it as a block inside the
 * *user's* next message, and a transcript stored in either shape cannot be
 * replayed to the other. Storing the meaning rather than the encoding also
 * means a user who switches vendor mid-thread keeps their history.
 *
 * The system prompt is deliberately NOT in here: Anthropic takes it as a
 * top-level field, and a `role: 'system'` entry in the messages array is a 400.
 * It is rebuilt from the newest spec on every session instead.
 */
/**
 * Images ride on the internal message, not on either vendor's shape.
 *
 * This adapter speaks two wires with genuinely different image encodings —
 * OpenAI takes a data URL in an `image_url` part, Anthropic takes base64 in a
 * `source` object — so the neutral form is kept here and each projection does
 * its own translation. Putting either vendor's shape in the shared type would
 * make the other one a conversion of a conversion.
 */
type ByokImage = { mediaType: string; base64: string };

/**
 * Anthropic extended thinking, kept exactly as it arrived (signature and all).
 * A tool loop that ran with thinking on must send the assistant's thinking
 * back in front of its tool calls, or the API refuses the next request.
 */
export type AnthropicThinking =
  | { type: 'thinking'; thinking: string; signature: string }
  | { type: 'redacted_thinking'; data: string };

export type ByokMessage =
  | { role: 'user'; content: string; images?: ByokImage[] }
  | { role: 'assistant'; content: string | null; toolCalls?: WireToolCall[]; thinking?: AnthropicThinking[] }
  | { role: 'tool'; toolCallId: string; content: string };

type SessionState = WireSessionState<ByokMessage>;

/**
 * The state as it is written to disk, with image data taken out.
 *
 * WHAT THIS PREVENTS
 *
 * `persist` writes the whole message array, pretty-printed, on every `save()`
 * -- and `save()` runs after every tool result. An image left in it is
 * megabytes of base64 rewritten on every turn for as long as the session
 * exists. That was already a latent cost for images a person attached; a
 * screenshot per browsing round turns it into a multi-megabyte disk write per
 * turn, forever, to resume a conversation nobody asked to resume.
 *
 * The lobstack adapter has had this since attachments landed. This one did
 * not, which nobody noticed because nothing had yet put an image into a
 * message the model produced.
 *
 * WHAT IT COSTS, SAID OUT LOUD
 *
 * A resumed session no longer has the image. The image is REPLACED by a
 * sentence rather than deleted, so a model reading resumed history can tell
 * that something was there and that it cannot see it any more -- which is the
 * difference between a gap it knows about and a gap it fills in.
 */
export function forPersistence(state: SessionState): SessionState {
  let stripped = false;
  const messages = state.messages.map((m) => {
    if (m.role !== 'user' || !m.images?.length) return m;
    stripped = true;
    const n = m.images.length;
    return {
      role: 'user' as const,
      content:
        `${m.content}\n\n_(${n} image${n === 1 ? '' : 's'} were attached to this message. ` +
        `They are not part of this session's saved history and cannot be seen now.)_`,
    };
  });
  return stripped ? { ...state, messages } : state;
}

/** How compact.ts reads and rewrites this engine's transcript (images stay on the message). */
export const BYOK_VIEW: TranscriptView<ByokMessage> = {
  role: (m) => m.role,
  text: (m) => (typeof m.content === 'string' ? m.content : null),
  withText: (m, text) => ({ ...m, content: text }) as ByokMessage,
  shortCalls: (m) => {
    if (m.role !== 'assistant' || !m.toolCalls?.length) return null;
    const short = m.toolCalls.map((c) => shortArguments(c.function.arguments));
    return short.some(Boolean) ? { ...m, toolCalls: m.toolCalls.map((c, i) => (short[i] ? { ...c, function: { ...c.function, arguments: short[i]! } } : c)) } : null;
  },
};

/* ------------------------------------------------------------------ */
/* OpenAI-compatible wire                                              */
/* ------------------------------------------------------------------ */

type OpenAiPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

type OpenAiMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | OpenAiPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: WireToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

/* Exported for tests: these two are where an out-of-order tool round becomes
   a 400, so they are the thing worth asserting on directly. */
export function toOpenAiMessages(system: string, messages: ByokMessage[]): OpenAiMessage[] {
  return [
    { role: 'system', content: system },
    ...messages.map((m): OpenAiMessage => {
      if (m.role === 'user') {
        // A string stays a string when there is nothing to attach, so an
        // ordinary turn puts the same bytes on the wire it always did.
        if (!m.images?.length) return { role: 'user', content: m.content };
        return {
          role: 'user',
          content: [
            { type: 'text', text: m.content },
            ...m.images.map((img) => ({
              type: 'image_url' as const,
              image_url: { url: `data:${img.mediaType};base64,${img.base64}` },
            })),
          ],
        };
      }
      if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
      return {
        role: 'assistant',
        content: m.content,
        ...(m.toolCalls && m.toolCalls.length > 0 ? { tool_calls: m.toolCalls } : {}),
      };
    }),
  ];
}

/* ------------------------------------------------------------------ */
/* Anthropic Messages wire                                             */
/* ------------------------------------------------------------------ */

type AnthropicBlock =
  | { type: 'text'; text: string }
  | {
      type: 'image';
      source: { type: 'base64'; media_type: string; data: string };
    }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; tool_use_id: string; content: string }
  | AnthropicThinking;

interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: AnthropicBlock[];
}

/** Arguments that did not survive the stream are sent as `{}` rather than as a crash. */
function toolInput(raw: string): unknown {
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}

/**
 * The transcript in Messages-API shape.
 *
 * The one non-obvious rule is the grouping. Tool results are not their own role
 * here — they are `tool_result` blocks in a `user` message — and when the model
 * issued two calls in one turn, both results must come back in a SINGLE user
 * message. Emitting one user message per result is accepted by nothing: the API
 * rejects an assistant turn whose `tool_use` blocks are not all answered by the
 * message directly after it. Since this adapter runs parallel tool calls by
 * design (two calls the model issued together get approved together), that case
 * is the normal one, not the edge.
 *
 * An assistant turn that produced neither text nor a tool call is dropped
 * rather than sent as an empty block list, which is also a 400 and carries no
 * information worth preserving.
 */
export function toAnthropicMessages(messages: ByokMessage[], opts: { thinking?: boolean } = {}): AnthropicMessage[] {
  const out: AnthropicMessage[] = [];
  /*
   * Thinking goes back only for the turn in progress -- the assistant messages
   * after the person's last message -- and only while thinking is on. That is
   * the one place the API requires it (a tool loop continuing), and sending
   * old thinking, or any thinking with thinking off, is a request it may
   * refuse for no benefit.
   */
  let lastUser = -1;
  messages.forEach((m, i) => {
    if (m.role === 'user') lastUser = i;
  });
  let results: AnthropicBlock[] = [];

  const flushResults = (): void => {
    if (results.length === 0) return;
    out.push({ role: 'user', content: results });
    results = [];
  };

  for (const m of messages) {
    if (m.role === 'tool') {
      results.push({ type: 'tool_result', tool_use_id: m.toolCallId, content: m.content });
      continue;
    }
    flushResults();

    if (m.role === 'user') {
      // Text first. Anthropic's own guidance is that an image placed before the
      // question it is about is answered better, but a text-first order is what
      // every other path here uses and consistency across the two vendors is
      // worth more than a documented preference.
      const blocks: AnthropicBlock[] = [{ type: 'text', text: m.content }];
      for (const img of m.images ?? []) {
        blocks.push({
          type: 'image',
          source: { type: 'base64', media_type: img.mediaType, data: img.base64 },
        });
      }
      out.push({ role: 'user', content: blocks });
      continue;
    }

    const blocks: AnthropicBlock[] = [];
    if (opts.thinking && messages.indexOf(m) > lastUser) blocks.push(...(m.thinking ?? []));
    if (m.content) blocks.push({ type: 'text', text: m.content });
    for (const call of m.toolCalls ?? []) {
      blocks.push({
        type: 'tool_use',
        id: call.id,
        name: call.function.name,
        input: toolInput(call.function.arguments),
      });
    }
    if (blocks.length > 0) out.push({ role: 'assistant', content: blocks });
  }

  flushResults();
  return out;
}

/**
 * Tools, flat.
 *
 * The Messages API takes `{name, description, input_schema}` directly, with no
 * `{type: 'function', function: {...}}` envelope around it. Sending the
 * Chat Completions shape here is accepted by no version of the API and fails
 * with a schema error that names a field the reader never wrote.
 */
function toAnthropicTools(local: LocalToolSpec[], mcp: McpTool[]): unknown[] {
  return [
    ...local.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters ?? { type: 'object', properties: {} },
    })),
    ...mcp.map((t) => ({
      // Namespaced for the same reason as the OpenAI path: two connectors may
      // both expose `search`, and a collision routes one server's call to the other.
      name: t.wireName,
      description: t.description,
      input_schema: t.parameters,
    })),
  ];
}

/* ------------------------------------------------------------------ */
/* Cost                                                                */
/* ------------------------------------------------------------------ */

/**
 * What this turn cost, and how much that figure can be trusted.
 *
 * BYOK NEVER PRODUCES `metered`, and no future edit to this function may make
 * it. `metered` means the seller's own charge for this exact request, and the
 * seller here is a vendor billing the user directly on an account we cannot
 * read, at a rate we do not know. The best that is available is our arithmetic
 * over the tokens the vendor reported and the bundled rate card — `estimated` —
 * and when the model is not in that card there is no honest number at all, so
 * it is `unpriced` with a zero that the UI is required to read as "missing"
 * rather than "free".
 *
 * For the same reason no `savingsUsd`, `baselineModel` or `baselineReason` is
 * ever emitted by this adapter: a saving is a subtraction, there is nothing here
 * to subtract from, and an absent reason is read downstream by `describeSaving`
 * as an unnamed comparison — which would be a claim about a baseline nobody
 * computed. Leaving the fields off is the only correct answer.
 */
function priceTurn(m: Meter, local: boolean): { costUsd: number; basis: CostBasis } {
  // A model on this computer: nobody bills for it, so the zero is true (local.ts).
  if (local) return { costUsd: 0, basis: 'local' };
  if (!findModel(m.model)) return { costUsd: 0, basis: 'unpriced' };
  return {
    costUsd: estimateCostUsd(m.model, m.tokensIn, m.tokensOut, m.tokensCached, m.tokensCacheWrite, m.tokensCacheWrite1h),
    basis: 'estimated',
  };
}

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

interface Endpoint {
  vendor: ByokVendor;
  baseUrl: string;
  /** `baseUrl` plus the vendor's API path, e.g. `https://api.openai.com/v1`. */
  apiRoot: string;
  apiKey: string;
  clientName: string;
  /** Set only by the local engine (local.ts): this wire, a server on this computer. */
  local?: LocalWire;
  /**
   * A model server on this computer: the local engine, or BYOK at a loopback
   * base URL. Gets the small-model handling in localTuning.ts (a tool subset,
   * a reply limit and sampling, tool calls read back from text). Pricing is
   * still `local` only for the local engine.
   */
  lean?: boolean;
  host?: ByokHost;
}

/**
 * What the `local` engine changes about this wire, and nothing else: its
 * calls are priced `local` (a true $0), its route says `local`, and the model
 * an agent names is mapped to one the server has (core localModels.ts).
 * Internal to this package -- never part of `ByokRuntimeOptions`, so a BYOK
 * key can never be priced as free.
 */
export interface LocalWire {
  mapModel: (requested: string) => string;
}

/**
 * Headers for one vendor.
 *
 * Unlike the Gateway adapter, nothing here re-attaches a credential across a
 * redirect. That trick is only ever defensible when you own both hostnames; a
 * user's OpenAI or Anthropic key being replayed to wherever a redirect points
 * is the single worst thing this file could do, so redirects are left to
 * `fetch`, which drops the credential on a host change exactly as it should.
 */
function headersFor(e: Endpoint, body: boolean): Record<string, string> {
  const headers: Record<string, string> =
    e.vendor === 'anthropic'
      ? { 'x-api-key': e.apiKey, 'anthropic-version': ANTHROPIC_VERSION }
      : // The local engine has no key, and "Bearer " with nothing after it is
        // refused by servers that check (llama-server with --api-key).
        e.apiKey ? { Authorization: `Bearer ${e.host?.key?.() ?? e.apiKey}` } : {};
  headers['user-agent'] = e.clientName;
  if (body) headers['content-type'] = 'application/json';
  return headers;
}

function completionsUrl(e: Endpoint): string {
  return e.vendor === 'anthropic' ? `${e.apiRoot}/messages` : `${e.apiRoot}/chat/completions`;
}

/** Every vendor lists models under its API root, and every one requires the key to do it. */
function modelsUrl(e: Endpoint): string {
  return `${e.apiRoot}/models`;
}

/**
 * Hosts document their base URL with the API path on (`http://localhost:11434/v1`,
 * `https://openrouter.ai/api/v1`), and appending it again is a 404.
 */
function apiRootFor(baseUrl: string, vendor: ByokVendor): string {
  const path = VENDORS[vendor].apiPath;
  return baseUrl.toLowerCase().endsWith(path) ? baseUrl : `${baseUrl}${path}`;
}

/**
 * The error a vendor sent, in words.
 *
 * OpenAI and Anthropic happen to agree on `{error: {message}}`, and an
 * OpenAI-compatible proxy that does not is read as text rather than being
 * reported as an empty string — "HTTP 500" with nothing after it is the message
 * that sends people to the wrong support desk.
 */
async function vendorError(res: Response): Promise<string> {
  let detail = '';
  try {
    const body = (await res.json()) as { error?: { message?: string } | string };
    const err = body?.error;
    detail = typeof err === 'string' ? err : (err?.message ?? '');
  } catch {
    detail = await res.text().catch(() => '');
  }
  return detail || `HTTP ${res.status}`;
}

/** The longest reply priced for a host with a monthly limit: longer than an agent's step ever is. */
const HOST_REPLY_TOKENS = 64_000;

/** OpenAI's "insufficient_quota", Anthropic's low balance, OpenRouter's and xAI's 402: the account has nothing left. */
const NO_MONEY = /insufficient[_ ]quota|exceeded your current quota|credit balance is too low|insufficient (?:credits|funds|balance)|out of credits|billing/i;

/**
 * A refusal another way to pay can get round. A plain 429 is not one: it was
 * already waited out (retry.ts). One that asks for a longer wait than that is.
 */
function refusalStop(res: Response, said: string): WayStop | null {
  if (res.status === 401) return { why: 'logged_out', until: null };
  if (res.status === 402) return { why: 'ran_out', until: null };
  const wait = retryAfterMs(res);
  if (res.status === 429 && wait !== null && wait > 20_000) return { why: 'ran_out', until: new Date(Date.now() + wait).toISOString() };
  if ((res.status === 429 || res.status === 400 || res.status === 403) && NO_MONEY.test(said)) return { why: 'ran_out', until: null };
  if (res.status === 404 || (res.status === 400 && /\bmodel\b.*(?:not (?:found|exist)|unknown|invalid|not a valid)|(?:unknown|invalid) model/i.test(said))) return { why: 'not_offered', until: null };
  return null;
}

/* ------------------------------------------------------------------ */
/* The session                                                         */
/* ------------------------------------------------------------------ */

interface TurnResult {
  text: string;
  toolCalls: WireToolCall[];
  /** The model stopped because it ran out of room (`length` / `max_tokens`). */
  hitLength: boolean;
  /** The model said it was done: a stop reason other than the length limit (ToolArgsGate.take). */
  finished: boolean;
  /** The stream ended with no sign the reply was complete (wire.ts `streamStopped`). */
  stopped: boolean;
  /** Anthropic only, when this turn ran with thinking on. */
  thinking?: AnthropicThinking[];
}

class ByokSession implements RuntimeSession {
  readonly sessionId: string;

  private readonly handlers = new Set<RuntimeEventHandler>();
  private readonly pendingDecisions = new Map<string, (d: PermissionDecision) => void>();
  private readonly system: string;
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
    private spec: StartSessionSpec,
    private readonly endpoint: Endpoint,
    private readonly maxToolRounds: number,
    private readonly f: typeof fetch,
    private readonly persist: (s: SessionState) => void,
    private readonly mcp: McpPool,
  ) {
    this.sessionId = state.sessionId;
    this.state.model = spec.model;
    this.state.threadId = spec.threadId;
    this.state.botId = spec.botId;

    // Rebuilt from the newest spec every time, so a bot whose instructions
    // changed takes effect on resume rather than replaying the prompt it was
    // created with. Which connectors started and which did not is stated
    // every time: a current statement that outranks a transcript saying
    // otherwise (see connectorsNote).
    const note = connectorsNote(mcp.status(), mcp.tools());
    this.system = note ? `${spec.systemPrompt}\n\n${note}` : spec.systemPrompt;
    /* A local model is offered some of its tools at a time, and this one to reach the rest. */
    if (endpoint.lean) this.spec = { ...spec, localTools: [...spec.localTools, findToolsSpec(() => this.toolCards(), TOOL_FAMILIES)] };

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

  /** The model this turn asks for: the dial's choice, or the session's own. */
  private turnModel(): string {
    return this.planned?.model || this.turn.model?.trim() || this.state.model;
  }

  /**
   * The call in flight, as the agent's limits planned it (modelRouting.ts
   * `planCall`): the model, after any fallback or price downgrade, and the
   * longest reply that keeps it under the price limit. Null outside a call.
   */
  private planned: { model: string; maxTokens: number | null; route: Omit<RouteInfo, 'engine' | 'model'> } | null = null;

  /** Whether this call asks Anthropic for extended thinking. */
  private thinkingOn(): boolean {
    // Thinking counts against max_tokens and needs room above its budget: a
    // price limit that leaves less turns it off rather than being broken.
    const room = this.planned?.maxTokens ?? Infinity;
    return Boolean(this.turn.reasoning) && this.endpoint.vendor === 'anthropic' && anthropicSupportsThinking(this.turnModel()) && room > ANTHROPIC_THINKING_BUDGET + 1024;
  }

  send(prompt: string, images: readonly RuntimeImage[] = [], opts: TurnOptions = {}): Promise<void> {
    const run = this.queue.then(() => {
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
   * Every iteration is a billable request on somebody's personal account, which
   * is why `maxToolRounds` is not optional. A model looping on a failing tool
   * against a Gateway shows up in a Console someone reads; against a BYOK key it
   * shows up on a credit card statement at the end of the month.
   */
  private async runTurn(prompt: string, images: readonly RuntimeImage[] = []): Promise<void> {
    if (this.closed) return;
    this.cancelled = false;
    this.state.turns += 1;
    this.watch.begin();
    this.args.begin();
    this.state.messages.push({
      role: 'user',
      content: prompt,
      ...(images.length > 0
        ? {
            images: images.map((img) => ({
              mediaType: img.mediaType,
              base64: Buffer.from(img.data).toString('base64'),
            })),
          }
        : {}),
    });
    this.save();

    await this.toolLoop();
  }

  /**
   * Model call, tools, model call, until it stops asking: the rest of a turn
   * once its prompt is in the transcript. Also how a turn a restart cut short
   * is finished (`finishResumedTurn`), so the model can still use tools there.
   */
  private async toolLoop(): Promise<void> {
    const rounds = this.spec.rounds ?? this.maxToolRounds;
    try {
      for (let round = 0; round < rounds; round += 1) {
        await this.spec.hold?.();
        const result = await this.callModel();
        if (this.cancelled) return this.finishEarly();

        if (result.toolCalls.length === 0) {
          this.state.messages.push({ role: 'assistant', content: result.text, ...(result.thinking?.length ? { thinking: result.thinking } : {}) });
          this.emit({ type: 'message', text: result.text });
          this.save();
          this.emit({ type: 'idle' });
          return;
        }

        // Before the calls are stored: a cut-off call's half-written arguments
        // become `{}` so they are not resent on every later round.
        this.args.take(result.toolCalls, result);

        this.state.messages.push({
          role: 'assistant',
          content: result.text || null,
          toolCalls: result.toolCalls,
          ...(result.thinking?.length ? { thinking: result.thinking } : {}),
        });
        this.save();

        // In parallel, deliberately: two calls the model issued together should
        // be approved together, not one after the other. That is also the case
        // the approval card's own `args` field exists for.
        // What one of them may depend on is messageOrder.ts.
        this.order.begin();
        await Promise.all(result.toolCalls.map((c) => this.runToolCall(c).finally(() => this.order.end(c.id, 'done'))));
        /* After the WHOLE round, once every tool_call_id has been answered. */
        this.flushToolImages();
        if (this.cancelled) return this.finishEarly();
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
      this.emit({ type: 'error', message: describeError(err), ...(err instanceof WayError ? { stop: err.stop } : {}) });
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
    const verdict = this.args.check(call, schema, { strict: this.strictTools() });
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
       * Collected, NOT pushed here. A user message between two parallel tool
       * results leaves a `tool_call_id` unanswered, which is a 400 on both
       * wires -- see `flushToolImages`, and see `flushResults` in
       * `toAnthropicMessages`, which exists because it happened once already.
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
    this.state.messages.push({ role: 'tool', toolCallId: call.id, content: capToolResult(content) });
    this.save();
  }

  /** Images a tool returned this round, waiting for the round to finish. */
  private roundImages: { label: string; images: readonly ByokImage[] }[] = [];

  /**
   * Put this round's tool images in front of the model, as one user message.
   *
   * No projection changes were needed for this: `ByokMessage`'s user variant
   * already carries `images`, and `toOpenAiMessages` and `toAnthropicMessages`
   * both already translate them. Putting the image inside `tool_result`
   * instead -- which Anthropic does permit -- would mean changing the shared
   * message type and both projections, for nothing a user could see.
   */
  private flushToolImages(): void {
    const rounds = this.roundImages;
    this.roundImages = [];
    if (rounds.length === 0) return;
    const all = rounds.flatMap((r) => r.images);
    const from = [...new Set(rounds.map((r) => r.label))].join(', ');
    this.state.messages.push({
      role: 'user',
      content: `${all.length} image${all.length === 1 ? '' : 's'} returned by ${from}.`,
      images: [...all],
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
    if (
      decision.decision === 'approve_for_session' &&
      !this.state.sessionApprovals.includes(ask.kind)
    ) {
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
   * The transcript, fitted to what `model` can read (compact.ts), and saved:
   * a conversation that got too long heals here instead of failing every turn.
   */
  private fitContext(model: string, reply: number, opts: { tools?: boolean }, share: number): void {
    const draft = this.endpoint.vendor === 'anthropic' ? this.anthropicBody(opts) : this.openAiBody(opts);
    const overhead = Math.max(0, estimateTokens(draft) - estimateTokens(this.state.messages));
    const window = this.windows.get(model) ?? DEFAULT_WINDOW_TOKENS;
    const fit = fitTranscript(this.state.messages, BYOK_VIEW, transcriptBudget(window, overhead, reply, share));
    if (fit.fits) return;
    this.state.messages = fit.messages;
    this.save();
  }

  /** One streamed model call, in whichever wire format this runtime speaks. */
  private async callModel(opts: { tools?: boolean } = {}): Promise<{ text: string; toolCalls: WireToolCall[]; hitLength: boolean; finished: boolean; stopped: boolean; thinking?: AnthropicThinking[] }> {
    const started = Date.now();
    this.controller = new AbortController();
    const anthropic = this.endpoint.vendor === 'anthropic';

    const url = completionsUrl(this.endpoint);
    const signal = this.controller.signal;
    /*
     * The agent's limits (modelRouting.ts). This engine serves exactly the
     * model it is asked for, so the allowed list is checked before the call,
     * the price limit shortens the reply or names a cheaper model, and a model
     * that fails before answering hands over to the next in the fallback order.
     */
    const budget = (id: string): CallRoute | null => this.withBudget(this.turn.route ?? null, id);
    const asked = this.turn.model?.trim() || this.state.model;
    const tried: string[] = [];
    /* Lets go of what this call set aside from the month's limit. */
    let release = (): void => undefined;
    // The local engine serves what is installed: a cloud id maps to it here.
    const serve = (id: string): string => this.endpoint.local?.mapModel(id) || id;
    let model = serve(asked);
    let fellBackFrom: string | null = null;
    let res: Response;
    /* Refitted and asked again when the vendor says the request is too long, before any fallback. */
    let refusals = 0;
    /* What was sent on the call that answered, to estimate its size when no usage comes back. */
    let payload = '';
    for (;;) {
      this.planned = null;
      const route = budget(model);
      const ceiling = anthropic ? (this.thinkingOn() ? ANTHROPIC_THINKING_MAX_TOKENS : ANTHROPIC_MAX_TOKENS) : ANTHROPIC_MAX_TOKENS;
      this.fitContext(model, ceiling, opts, refitShare(refusals));
      this.planned = { model, maxTokens: null, route: {} };
      const draft = anthropic ? this.anthropicBody(opts) : this.openAiBody(opts);
      const host = this.endpoint.host;
      const longest = host ? HOST_REPLY_TOKENS : ceiling;
      const plan = planCall(model, estimateTokens(draft), longest, route);
      if (plan.kind === 'refuse') {
        this.planned = null;
        const b = host?.budget?.(model);
        if (b && b.leftUsd < (this.turn.route?.maxCallUsd ?? Infinity)) {
          throw new WayError(`${host!.label} is close to the monthly limit you set, and this could go past it, so nothing was sent.`, { why: 'ran_out', until: b.resetsAt });
        }
        throw new Error(plan.reason);
      }
      release();
      release = host?.hold?.(plan.estimateUsd ?? 0) ?? release;
      this.planned = {
        model: plan.model,
        // Sent only when the limit made it shorter than the vendor's default would be.
        maxTokens: route?.maxCallUsd && (!host || plan.maxTokens < longest) ? plan.maxTokens : null,
        route: {
          requested: asked,
          fellBackFrom,
          downgradedFrom: plan.downgradedFrom ?? null,
          limitUsd: this.turn.route?.maxCallUsd ?? null,
        },
      };
      payload = JSON.stringify(anthropic ? this.anthropicBody(opts) : this.openAiBody(opts));
      let failure: string;
      let worthy: boolean;
      let stop: WayStop | null = null;
      try {
        // A host that is busy for a moment ("Service temporarily unavailable",
        // overloaded, rate limited) is asked again before the run is failed.
        const sent = await fetchRetrying(
          () => this.f(url, { method: 'POST', headers: headersFor(this.endpoint, true), body: payload, signal }),
          signal,
        );
        if (sent.res.ok && sent.res.body) {
          res = sent.res;
          break;
        }
        const said = await vendorError(sent.res);
        if (refusals < MAX_REFITS && isContextRefusal(said)) {
          const window = windowFromRefusal(said);
          if (window) this.windows.set(model, window);
          refusals += 1;
          continue;
        }
        failure = describeRefusal(url, sent.res.status, said, sent.attempts);
        worthy = isFallbackWorthy(sent.res.status, said);
        stop = refusalStop(sent.res, said);
      } catch (err) {
        if (signal.aborted) {
          release();
          throw err;
        }
        failure = err instanceof Error ? err.message : String(err);
        worthy = true;
      }
      tried.push(plan.model);
      const next = worthy ? nextFallback(route, [asked, ...tried]) : undefined;
      // On the local engine several fallbacks can map to the one installed
      // model; asking it again is not a fallback.
      if (!next || tried.includes(serve(next))) {
        this.planned = null;
        release();
        throw stop ? new WayError(failure, stop) : new Error(failure);
      }
      fellBackFrom ??= asked;
      model = serve(next);
    }

    // Filled in as the stream is read, so a call that dies part-way -- an
    // error frame, a dropped connection, the stop button -- still reports the
    // input the vendor read and will bill. Before this, only a call that
    // finished cleanly was counted.
    const meter = newMeter(this.turnModel());
    let result: TurnResult;
    try {
      result = anthropic
        ? await this.readAnthropicStream(res.body!, meter)
        : await this.readOpenAiStream(res.body!, meter, opts.tools !== false);
    } catch (err) {
      if (meter.seen) this.emitUsage(meter, started, true);
      this.planned = null;
      release();
      throw err;
    }
    /*
     * A local server that sends no usage frame (older llama.cpp, some Ollama
     * builds) would record the call as zero tokens. Counted from what was
     * sent and what came back instead, and marked as an estimate.
     */
    let estimated = false;
    if (this.endpoint.lean && !meter.seen) {
      meter.tokensIn = estimateTokens(payload);
      meter.tokensOut = estimateTokens(result.text) + result.toolCalls.reduce((n, c) => n + estimateTokens(c.function.name + c.function.arguments), 0);
      estimated = true;
    }
    this.emitUsage(meter, started, false, estimated);
    this.planned = null;
    release();

    return {
      text: result.text,
      toolCalls: result.toolCalls,
      hitLength: result.hitLength,
      finished: result.finished,
      stopped: result.stopped,
      ...(result.thinking?.length ? { thinking: result.thinking } : {}),
    };
  }

  /**
   * The agent's own limits, tightened by what the host may still be paid this
   * month. Refused here, before anything is sent, once nothing is left.
   */
  private withBudget(route: CallRoute | null, model: string): CallRoute | null {
    const b = this.endpoint.host?.budget?.(model);
    if (!b) return route;
    const free = b.price !== null && b.price.in === 0 && b.price.out === 0;
    if (free) return route;
    if (b.leftUsd <= 0) throw new WayError(`${this.endpoint.host!.label} has reached the monthly limit you set, so nothing was sent.`, { why: 'ran_out', until: b.resetsAt });
    const own = route?.maxCallUsd ?? null;
    const base: CallRoute = route ?? { maxCallUsd: null, overLimit: 'refuse', companies: null, models: null, fallback: [], prices: {}, exact: true };
    return {
      ...base,
      maxCallUsd: own === null ? b.leftUsd : Math.min(own, b.leftUsd),
      /* The month's limit never turns into a different model: it stops, and the next way to pay takes over. */
      ...(own === null || b.leftUsd < own ? { overLimit: 'refuse' as const } : {}),
      prices: b.price ? { ...base.prices, [model]: b.price } : base.prices,
    };
  }

  private emitUsage(meter: Meter, started: number, incomplete: boolean, estimated = false): void {
    const priced = this.hostPrice(meter) ?? priceTurn(meter, Boolean(this.endpoint.local));
    this.endpoint.host?.spent?.(priced.costUsd);
    this.emit({
      type: 'usage',
      usage: {
        model: meter.model,
        tokensIn: meter.tokensIn,
        tokensOut: meter.tokensOut,
        tokensCached: meter.tokensCached,
        tokensCacheWrite: meter.tokensCacheWrite,
        tokensCacheWrite1h: meter.tokensCacheWrite1h,
        ...(incomplete ? { incomplete: true } : {}),
        ...(estimated ? { tokensEstimated: true } : {}),
        costUsd: priced.costUsd,
        costBasis: priced.basis,
        // No savingsUsd, no baseline. See priceTurn: there is no receipt and no
        // baseline here, and an omitted field is the only honest form of that.
        latencyMs: Date.now() - started,
        // Which model answered. Nothing routes here, so only a fallback or the
        // price limit can make it differ from the one asked for.
        route: { engine: this.endpoint.local ? 'local' : 'byok', model: meter.model, ...(this.planned?.route ?? {}) },
      },
    });
  }

  /** The host's own figure for the call, or its published price; null when this is a maker's own API. */
  private hostPrice(m: Meter): { costUsd: number; basis: CostBasis } | null {
    if (m.costUsd !== undefined) return { costUsd: m.costUsd, basis: 'metered' };
    const p = this.endpoint.host?.budget?.(m.model)?.price;
    if (!p) return null;
    return { costUsd: ((m.tokensIn + m.tokensCached + m.tokensCacheWrite) * p.in + m.tokensOut * p.out) / 1_000_000, basis: 'estimated' };
  }

  /**
   * Whether tools are offered with `strict: true` (OpenAI Structured Outputs).
   * Only OpenAI's own API: it is the host whose acceptance of the field is
   * known. xAI, Gemini's compatibility surface and a pasted base URL (Azure,
   * OpenRouter, a local llama.cpp or Ollama) may refuse a field they do not
   * know, so they get the schema without it -- and every call is checked
   * against it here either way (ToolArgsGate). This is the seam for a local
   * engine: a host that can constrain decoding to a schema says so here.
   */
  private strictTools(): boolean {
    if (this.endpoint.vendor !== 'openai') return false;
    try {
      return new URL(this.endpoint.apiRoot).host === 'api.openai.com';
    } catch {
      return false;
    }
  }

  private openAiBody(opts: { tools?: boolean } = {}): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model: this.turnModel(),
      messages: toOpenAiMessages(this.system, this.state.messages),
      stream: true,
      // Without this the trailing usage frame never arrives on a streamed
      // response, and every turn reports zero tokens at zero cost.
      stream_options: { include_usage: true },
    };
    /* Only under a price limit. OpenAI's own API takes `max_completion_tokens`; the compatible hosts take `max_tokens`. */
    const cap = this.planned?.maxTokens;
    if (this.endpoint.lean) return this.leanBody(body, opts, cap ?? null);
    if (cap) body[this.endpoint.vendor === 'openai' && !this.endpoint.host ? 'max_completion_tokens' : 'max_tokens'] = cap;
    if (this.endpoint.host?.body) Object.assign(body, this.endpoint.host.body());
    const tools = toWireTools(this.spec.localTools, this.mcp.tools(), { strict: this.strictTools() });
    if (tools.length > 0) {
      body.tools = tools;
      /* The wrap-up call: the tools stay declared (the transcript uses them) but none may be called. */
      if (opts.tools === false) body.tool_choice = 'none';
    }
    return body;
  }

  /**
   * The request for a model server on this computer (localTuning.ts): a
   * reply limit, the model family's sampling, and only the tools this turn
   * needs, described briefly. The wrap-up call sends no tools at all rather
   * than `tool_choice: 'none'`, which local chat templates handle unevenly.
   */
  private leanBody(body: Record<string, unknown>, opts: { tools?: boolean }, cap: number | null): Record<string, unknown> {
    body.max_tokens = Math.min(cap ?? LOCAL_MAX_TOKENS, LOCAL_MAX_TOKENS);
    Object.assign(body, samplingFor(String(body.model ?? '')));
    if (opts.tools === false) return body;
    const all = toWireTools(this.spec.localTools, this.mcp.tools()).map(compactWireTool) as { function: { name: string; description: string } }[];
    const offered = this.offeredTools(all);
    const tools = all.filter((t) => offered.has(t.function.name));
    if (tools.length > 0) body.tools = tools;
    return body;
  }

  /**
   * The tools offered to a local model on this call (localTuning.ts
   * `pickTools`): judged on the last few things the person (or routine)
   * asked, keeping every tool the conversation has already called. The rest
   * stay the agent's -- a call to one still runs -- they are just not
   * described to a model with a small context.
   */
  private offeredTools(all: { function: { name: string; description: string } }[]): Set<string> {
    const sizes = new Map(all.map((t) => [t.function.name, JSON.stringify(t).length]));
    const cards = this.toolCards().map((c) => ({ ...c, size: sizes.get(c.name) ?? 0 }));
    const asked: string[] = [];
    const used = new Set<string>();
    for (const m of this.state.messages) {
      if (m.role === 'user' && !m.images?.length) asked.push(m.content);
      if (m.role !== 'assistant') continue;
      for (const c of m.toolCalls ?? []) {
        used.add(c.function.name);
        /* What it looked for is offered from then on, read back from the transcript so it holds after a restart. */
        if (c.function.name === 'find_tools') for (const n of foundTools(cards, needOf(prettyArgs(c.function.arguments).parsed), TOOL_FAMILIES)) used.add(n);
      }
    }
    const offered = pickTools(cards, asked.slice(-3), used, TOOL_FAMILIES);
    /* Everything fits: there is nothing left to find. */
    if (offered.size === cards.length) offered.delete('find_tools');
    return offered;
  }

  /** Every tool this session has, as the picker reads them. The full descriptions judge relevance. */
  private toolCards(): ToolCard[] {
    return [
      ...this.spec.localTools.map((t) => ({ name: t.name, description: t.description, agents: agentsOf(t.parameters) })),
      /* `browser` is the app's own, on every agent; any other server is one the person gave this agent. */
      ...this.mcp.tools().map((t) => ({ name: t.wireName, description: `${t.server} ${t.tool}. ${t.description}`, ...(t.server !== 'browser' ? { connector: t.server } : {}) })),
    ];
  }

  private anthropicBody(opts: { tools?: boolean } = {}): Record<string, unknown> {
    const thinking = this.thinkingOn();
    const body: Record<string, unknown> = {
      model: this.turnModel(),
      // Top-level, not a message. See ByokMessage.
      system: this.system,
      // Thinking counts against max_tokens, which must exceed its budget.
      max_tokens: this.planned?.maxTokens ?? (thinking ? ANTHROPIC_THINKING_MAX_TOKENS : ANTHROPIC_MAX_TOKENS),
      messages: toAnthropicMessages(this.state.messages, { thinking }),
      stream: true,
    };
    if (thinking) body.thinking = { type: 'enabled', budget_tokens: ANTHROPIC_THINKING_BUDGET };
    const tools = toAnthropicTools(this.spec.localTools, this.mcp.tools());
    if (tools.length > 0) {
      body.tools = tools;
      if (opts.tools === false) body.tool_choice = { type: 'none' };
    }
    return body;
  }

  /** Chat Completions: text deltas, plus tool calls assembled from indexed fragments. */
  private async readOpenAiStream(body: ReadableStream<Uint8Array>, meter: Meter, toolsOn = true): Promise<TurnResult> {
    let text = '';
    const calls = new Map<number, WireToolCall>();
    let hitLength = false;
    let finished = false;
    let sawEnd = false;

    for await (const event of sseEvents(body)) {
      if (event === '[DONE]') {
        sawEnd = true;
        break;
      }
      let frame: {
        choices?: { delta?: StreamChoiceDelta; finish_reason?: string | null }[];
        usage?: unknown;
        model?: string;
      };
      try {
        frame = JSON.parse(event);
      } catch {
        continue; // A partial frame is not worth killing a turn over.
      }
      if (frame.model) meter.model = frame.model;
      if (frame.usage) readOpenAiUsage(meter, frame.usage);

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
      // first and the arguments spread across many. Keying on the index rather
      // than on the id matters: only the first fragment carries an id.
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

    /* Thrown here, so callModel still reports what the vendor read and will bill (see `meter`). */
    if (endedEarly({ sawEnd, finished, hitLength, toolCalls: calls.size })) throw new Error(STREAM_CUT_OFF);
    /*
     * A local model that wrote its call as text (localTuning.ts): read back
     * as a call when it names a tool this session has. Not on the wrap-up
     * call, where no tool may run.
     */
    if (this.endpoint.lean && toolsOn && calls.size === 0) {
      const localNames = this.spec.localTools.map((t) => t.name);
      const remote = this.mcp.tools();
      const found = recoverTextToolCalls(text, (name) => resolveToolName(name, localNames, remote) !== null);
      if (found) {
        found.calls.forEach((c, i) => calls.set(i, { id: newId('tc'), type: 'function', function: { name: c.name, arguments: c.arguments } }));
        text = found.rest;
      }
    }
    return {
      text,
      hitLength,
      finished,
      stopped: streamStopped({ sawEnd, finished, hitLength }),
      toolCalls: [...calls.values()],
    };
  }

  /**
   * The Messages API: named events carrying a block-structured message.
   *
   * The shape worth spelling out is `input_json_delta`. A tool call's arguments
   * do not arrive as JSON — they arrive as `partial_json`, arbitrary string
   * slices of a JSON document that are individually unparseable. They must be
   * concatenated across every delta for that block index and parsed only once
   * `content_block_stop` says the block is whole. Parsing early gets a syntax
   * error on every call that took more than one frame, which is all of them.
   *
   * Usage is split across two frames by design: `message_start` knows the input
   * count before generation begins, and only `message_delta` at the end knows
   * how many tokens came out.
   */
  private async readAnthropicStream(body: ReadableStream<Uint8Array>, meter: Meter): Promise<TurnResult> {
    let text = '';
    const open = new Map<number, { id: string; name: string; json: string }>();
    const calls: WireToolCall[] = [];
    /* Thinking blocks by index, in the order they arrive; kept whole for the next request. */
    const thinkingAt = new Map<number, AnthropicThinking>();
    let hitLength = false;
    let finished = false;
    let sawEnd = false;

    for await (const event of sseEvents(body)) {
      let frame: {
        type?: string;
        index?: number;
        message?: { model?: string; usage?: unknown };
        content_block?: { type?: string; id?: string; name?: string; data?: string };
        delta?: { type?: string; text?: string; partial_json?: string; stop_reason?: string; thinking?: string; signature?: string };
        usage?: unknown;
        error?: { message?: string };
      };
      try {
        frame = JSON.parse(event);
      } catch {
        continue;
      }
      // A vendor that fails after the stream opened says so in a frame; read
      // it, or the failure shows as an empty reply.
      const failed = (frame as { error?: { message?: string } }).error;
      if (failed) throw new Error(failed.message?.trim() || 'the model ended the stream with an error');

      switch (frame.type) {
        case 'message_start': {
          if (frame.message?.model) meter.model = frame.message.model;
          readAnthropicUsage(meter, frame.message?.usage);
          break;
        }
        case 'content_block_start': {
          if (frame.content_block?.type === 'thinking') {
            thinkingAt.set(frame.index ?? 0, { type: 'thinking', thinking: '', signature: '' });
          } else if (frame.content_block?.type === 'redacted_thinking') {
            thinkingAt.set(frame.index ?? 0, { type: 'redacted_thinking', data: frame.content_block.data ?? '' });
          }
          if (frame.content_block?.type === 'tool_use') {
            open.set(frame.index ?? 0, {
              id: frame.content_block.id ?? newId('tc'),
              name: frame.content_block.name ?? '',
              json: '',
            });
          }
          break;
        }
        case 'content_block_delta': {
          const d = frame.delta;
          if (d?.type === 'text_delta' && typeof d.text === 'string' && d.text.length > 0) {
            text += d.text;
            this.emit({ type: 'text_delta', text: d.text });
          } else if (d?.type === 'thinking_delta' && typeof d.thinking === 'string') {
            const block = thinkingAt.get(frame.index ?? 0);
            if (block?.type === 'thinking') block.thinking += d.thinking;
            if (d.thinking) this.emit({ type: 'thinking_delta', text: d.thinking });
          } else if (d?.type === 'signature_delta' && typeof d.signature === 'string') {
            const block = thinkingAt.get(frame.index ?? 0);
            if (block?.type === 'thinking') block.signature += d.signature;
          } else if (d?.type === 'input_json_delta' && typeof d.partial_json === 'string') {
            const block = open.get(frame.index ?? 0);
            if (block) block.json += d.partial_json;
          }
          break;
        }
        case 'content_block_stop': {
          const index = frame.index ?? 0;
          const block = open.get(index);
          if (block) {
            open.delete(index);
            calls.push({
              id: block.id,
              type: 'function',
              // A tool taking no arguments emits no `input_json_delta` at all,
              // which is an empty string and not valid JSON.
              function: { name: block.name, arguments: block.json || '{}' },
            });
          }
          break;
        }
        case 'message_stop': {
          sawEnd = true;
          break;
        }
        case 'message_delta': {
          if (frame.delta?.stop_reason === 'max_tokens') hitLength = true;
          else if (frame.delta?.stop_reason) finished = true;
          // Cumulative, and on newer API versions and most proxies the only
          // frame with the real input and cache counts. See meter.ts.
          readAnthropicUsage(meter, frame.usage);
          break;
        }
        case 'error': {
          // An error frame ends the stream mid-message. Surfacing it is the
          // difference between "the model failed" and a silently truncated
          // answer the user reads as the model's actual reply.
          throw new Error(frame.error?.message ?? 'the model ended the stream with an error');
        }
        default:
          break;
      }
    }

    // Any block still open never got its `content_block_stop`, so its arguments
    // are a truncated JSON document. Running a tool on half its arguments is
    // worse than not running it -- but dropping the call silently left the
    // model believing it had acted. It is kept, marked cut off by
    // ToolArgsGate, and answered with the reason instead of run.
    for (const block of open.values()) {
      calls.push({ id: block.id, type: 'function', function: { name: block.name, arguments: block.json || '{' } });
      hitLength = true;
    }
    open.clear();
    if (endedEarly({ sawEnd, finished, hitLength, toolCalls: calls.length })) throw new Error(STREAM_CUT_OFF);

    const thinking = [...thinkingAt.entries()].sort((a, b) => a[0] - b[0]).map(([, b]) => b);
    return { text, hitLength, finished, stopped: streamStopped({ sawEnd, finished, hitLength }), toolCalls: calls, ...(thinking.length ? { thinking } : {}) };
  }
}

/* ------------------------------------------------------------------ */
/* Models                                                              */
/* ------------------------------------------------------------------ */

/**
 * Ids a vendor's listing returns that no chat runtime can call.
 *
 * `/v1/models` on a real OpenAI account is every model the account can reach,
 * which includes embeddings, speech, transcription, moderation and image
 * models. Putting those in the model picker means somebody eventually selects
 * `whisper-1` for a bot and finds out at the first message, which is the worst
 * possible moment to learn it.
 *
 * Matched on a prefix, and anything unrecognised is KEPT: a chat model released
 * tomorrow must appear the day it ships, and a stray non-chat row in the table
 * is a much cheaper mistake than a chat model nobody can select.
 */
const NON_CHAT_PREFIXES = [
  'text-embedding',
  'text-moderation',
  'omni-moderation',
  'whisper',
  'tts-',
  'dall-e',
  'gpt-image',
  'babbage-',
  'davinci-',
  'embedding-',
  'gemini-embedding',
  'imagen-',
  'veo-',
  'aqa',
  'grok-2-image',
  'grok-imagine',
];

function isChatModel(id: string): boolean {
  return !NON_CHAT_PREFIXES.some((p) => id.startsWith(p));
}

/** One entry of either vendor's `/v1/models`. Anthropic adds `display_name`. */
interface VendorModel {
  id: string;
  display_name?: string;
}

/**
 * What the vendor will serve, priced from the bundled card where we can.
 *
 * Neither vendor publishes prices on this endpoint, so unlike the Gateway there
 * is no seller to ask and the local catalogue is the only rate card there is. A
 * model we cannot price is still offered, at zero, rather than hidden — an
 * unpriced model is a reporting gap, not a reason to refuse the model — and the
 * `unpriced` basis on its usage events is what stops the Spend view calling it
 * free.
 */
function toDescriptors(models: VendorModel[]): ModelDescriptor[] {
  return models
    .filter((m) => typeof m.id === 'string')
    // Gemini lists `models/gemini-…`; the bare id is what a bot should store.
    .map((m) => ({ ...m, id: m.id.replace(/^models\//, '') }))
    .filter((m) => isChatModel(m.id))
    .map((m) => {
      const known = findModel(m.id);
      return {
        id: m.id,
        name: m.display_name ?? known?.name ?? m.id,
        tier: known?.tier ?? 'balanced',
        inputUsdPerMTok: known?.inputUsdPerMTok ?? 0,
        outputUsdPerMTok: known?.outputUsdPerMTok ?? 0,
        cachedInputUsdPerMTok: known?.cachedInputUsdPerMTok ?? 0,
      };
    });
}

/* ------------------------------------------------------------------ */
/* The runtime                                                         */
/* ------------------------------------------------------------------ */

function resolveVendor(opts: ByokRuntimeOptions): ByokVendor {
  if (opts.vendor) return opts.vendor;
  const fromEnv = process.env.BYOK_VENDOR;
  return isVendor(fromEnv) ? fromEnv : 'openai';
}

function resolveKey(opts: ByokRuntimeOptions, vendor: ByokVendor): string {
  if (opts.apiKey) return opts.apiKey;
  return process.env.BYOK_API_KEY ?? process.env[VENDORS[vendor].envKey] ?? '';
}

export function createByokRuntime(opts: ByokRuntimeOptions = {}, local?: LocalWire): AgentRuntime {
  const vendor = local ? 'openai' : resolveVendor(opts);
  // `||`, not `??`: an empty string in a config file means "the default", not
  // "http:///v1/messages".
  const baseUrl = trimTrailing(opts.baseUrl || process.env.BYOK_BASE_URL || VENDORS[vendor].baseUrl, '/');
  const endpoint: Endpoint = {
    vendor,
    baseUrl,
    apiRoot: opts.host?.exact ? baseUrl : apiRootFor(baseUrl, vendor),
    lean: Boolean(local) || (vendor === 'openai' && isLoopbackUrl(baseUrl)),
    // No key for the local engine, and no fallback to the environment's either:
    // a BYOK_API_KEY must not be sent to a local server.
    apiKey: local ? '' : resolveKey(opts, vendor),
    clientName: opts.clientName ?? DEFAULT_CLIENT_NAME,
    ...(local ? { local } : {}),
    ...(opts.host ? { host: opts.host } : {}),
  };
  const maxToolRounds = opts.maxToolRounds ?? DEFAULT_MAX_TOOL_ROUNDS;
  const f = opts.fetchImpl ?? fetch;
  const dir = opts.persistDir;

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
      return parseState<ByokMessage>(
        await readFile(join(dir, safeFileName(sessionId)), 'utf8'),
        sessionId,
      );
    } catch {
      return null;
    }
  }


  async function listModels(): Promise<Response> {
    return f(modelsUrl(endpoint), {
      method: 'GET',
      signal: controlSignal(),
      headers: headersFor(endpoint, false),
    });
  }

  /** The vendor's own list, or null when it could not be read. */
  async function offered(): Promise<ModelDescriptor[] | null> {
    try {
      const res = await listModels();
      if (!res.ok) return null;
      const body = (await res.json()) as { data?: VendorModel[] };
      const mapped = toDescriptors(body.data ?? []);
      return mapped.length > 0 ? mapped : null;
    } catch {
      return null;
    }
  }

  return {
    engine: 'byok',

    /*
     * Both vendors here take images, and each takes them differently — OpenAI
     * as a data URL in an `image_url` part, Anthropic as base64 in a `source`
     * object. `toOpenAiMessages` and `toAnthropicMessages` each do their own
     * translation from the neutral form, which is why this is one capability
     * rather than two.
     */
    capabilities: { images: true, imageMediaTypes: COMMON_IMAGE_MEDIA_TYPES, effort: true },

    // Nothing to connect to: the vendor is a request away and holds no session.
    // Deliberately does NOT verify the key — a bad one must reach the sign-in
    // screen through auth(), not stop the daemon from starting.
    async start(): Promise<void> {},
    async stop(): Promise<void> {},

    /**
     * Ask the vendor whether this key is real.
     *
     * A real request, not a length check on a string. The Gateway adapter
     * learned this the expensive way — it once verified a key against a
     * catalogue that answers 200 to anybody, so every non-empty string read as
     * signed in and the failure surfaced mid-run. `/v1/models` is the right
     * probe HERE for the opposite reason: at a direct vendor it is
     * authenticated, it is free, and it returns nothing the user is billed for.
     * A one-token completion would also work and would put a charge on somebody
     * else's card every time the app starts.
     *
     * The three answers are kept apart on purpose. A rejected key and an
     * unreachable vendor need different sentences from the user: "re-mint your
     * key" is the wrong instruction when the vendor is the thing that is down.
     */
    async auth(): Promise<AuthStatus> {
      if (!endpoint.apiKey) {
        const where = `${VENDORS[vendor].keysAt}, then set ${VENDORS[vendor].envKey}`;
        return {
          authenticated: false,
          method: 'none',
          detail: `No API key for this engine. Create one at ${where} (or pass it in settings).`,
        };
      }
      try {
        const res = await listModels();
        if (res.ok) {
          return {
            authenticated: true,
            method: 'byok',
            detail: `Using your own ${VENDORS[vendor].label} key at ${endpoint.baseUrl}. Usage is billed to you by the vendor, not metered here.`,
          };
        }
        if (res.status === 401 || res.status === 403) {
          return {
            authenticated: false,
            method: 'none',
            detail: `The vendor rejected that key: ${await vendorError(res)}`,
          };
        }
        return {
          authenticated: false,
          method: 'none',
          detail: `Could not reach ${endpoint.baseUrl} to check the key: ${await vendorError(res)}`,
        };
      } catch (err) {
        // A DNS failure, a refused connection, a proxy in the way. The text is
        // the error's own, because a guess at which of those it was is worse
        // than the message the network already produced.
        return { authenticated: false, method: 'none', detail: describeError(err) };
      }
    },

    /**
     * Degrades to the bundled catalogue, on purpose.
     *
     * Same rule as the Copilot adapter: offline, unauthenticated, or pointed at
     * a custom base URL that does not implement `/v1/models` at all — several
     * OpenAI-compatible servers do not — the Settings model table and the Spend
     * view still have to render something. A static six-model list is a worse
     * answer than the vendor's own and a far better one than an empty screen.
     */
    async models(): Promise<ModelDescriptor[]> {
      return (await offered()) ?? MODEL_CATALOG;
    },

    offered,

    async startSession(spec: StartSessionSpec): Promise<RuntimeSession> {
      // Prefixed like the other engines', and not a harness domain id: the
      // session id belongs to the engine, and IdPrefix is the product's
      // vocabulary.
      const state = freshState<ByokMessage>(`byok_${newId('run').slice(4)}`, spec);
      persist(state);
      // Per session, not per runtime: a connector subprocess holds the
      // credentials of whoever opened the thread, and two bots must not share one.
      const mcp = await McpPool.connect(spec.mcpServers);
      return new ByokSession(state, spec, endpoint, maxToolRounds, f, persist, mcp);
    },

    async resumeSession(sessionId: string, spec: StartSessionSpec): Promise<RuntimeSession> {
      const state = (await load(sessionId)) ?? freshState<ByokMessage>(sessionId, spec);
      const mcp = await McpPool.connect(spec.mcpServers);
      return new ByokSession(state, spec, endpoint, maxToolRounds, f, persist, mcp);
    },
  };
}
