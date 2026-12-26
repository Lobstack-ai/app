/**
 * What one model request used, read from whatever the vendor said about it.
 *
 * Kept apart from the engines because the same arithmetic was done three
 * times and wrong three different ways. The rules, each learned from a bill
 * that did not match:
 *
 * ANTHROPIC (Messages API). `input_tokens` is FRESH input only. Cache reads
 * (`cache_read_input_tokens`) and cache writes (`cache_creation_input_tokens`)
 * are reported beside it, never inside it, and a write is billed above the
 * input rate. Usage arrives twice: `message_start` before generation and
 * `message_delta` at the end, and the end frame is cumulative -- newer API
 * versions, and every proxy that translates from another backend, put the
 * real input counts there and a placeholder in the start frame. So every
 * field is read from both and the larger kept.
 *
 * CHAT COMPLETIONS (OpenAI, the Lobstack Gateway, OpenRouter, LiteLLM, most
 * resellers). `prompt_tokens` INCLUDES the cached part
 * (`prompt_tokens_details.cached_tokens`) and, where a reseller caches for
 * Anthropic, the written part (`cache_write_tokens`, or the Anthropic names
 * passed through). Fresh input is what is left, so nothing is priced twice.
 */

export interface Meter {
  model: string;
  /** Fresh input: neither read from nor written to the cache. */
  tokensIn: number;
  tokensOut: number;
  /** Read back from the prompt cache. */
  tokensCached: number;
  /** Written into the prompt cache, all durations. */
  tokensCacheWrite: number;
  /** The part of `tokensCacheWrite` kept for an hour. */
  tokensCacheWrite1h: number;
  /** True once the vendor has said anything about usage: from then on the call is billed. */
  seen: boolean;
  /** What the host says it charged, in dollars (OpenRouter sends it on every reply). */
  costUsd?: number;
}

export function newMeter(model: string): Meter {
  return { model, tokensIn: 0, tokensOut: 0, tokensCached: 0, tokensCacheWrite: 0, tokensCacheWrite1h: 0, seen: false };
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/** Anthropic `usage`, from `message_start.message.usage` or `message_delta.usage`. Cumulative: keep the larger. */
export function readAnthropicUsage(meter: Meter, usage: unknown): void {
  const u = obj(usage);
  if (!usage || typeof usage !== 'object') return;
  const keep = (key: 'tokensIn' | 'tokensOut' | 'tokensCached' | 'tokensCacheWrite' | 'tokensCacheWrite1h', v: number | undefined) => {
    if (v === undefined) return;
    meter[key] = Math.max(meter[key], v);
    meter.seen = true;
  };
  keep('tokensIn', num(u.input_tokens));
  keep('tokensOut', num(u.output_tokens));
  keep('tokensCached', num(u.cache_read_input_tokens));
  const creation = obj(u.cache_creation);
  const w5 = num(creation.ephemeral_5m_input_tokens);
  const w1 = num(creation.ephemeral_1h_input_tokens);
  const total = num(u.cache_creation_input_tokens) ?? (w5 !== undefined || w1 !== undefined ? (w5 ?? 0) + (w1 ?? 0) : undefined);
  keep('tokensCacheWrite', total);
  keep('tokensCacheWrite1h', w1);
}

/** Chat Completions `usage`. Usually one frame, at the end; a later frame replaces an earlier one. */
export function readOpenAiUsage(meter: Meter, usage: unknown): void {
  if (!usage || typeof usage !== 'object') return;
  const u = obj(usage);
  const details = obj(u.prompt_tokens_details);
  const prompt = num(u.prompt_tokens) ?? num(u.input_tokens) ?? 0;
  const cached = num(details.cached_tokens) ?? num(u.cache_read_input_tokens) ?? 0;
  const written = num(details.cache_write_tokens) ?? num(details.cache_creation_tokens) ?? num(u.cache_creation_input_tokens) ?? 0;
  meter.tokensCached = cached;
  meter.tokensCacheWrite = written;
  meter.tokensCacheWrite1h = 0;
  meter.tokensIn = Math.max(0, prompt - cached - written);
  meter.tokensOut = num(u.completion_tokens) ?? num(u.output_tokens) ?? 0;
  const cost = num(u.cost);
  if (cost !== undefined) meter.costUsd = cost;
  meter.seen = true;
}
