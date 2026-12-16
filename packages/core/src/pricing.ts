/**
 * Model pricing and the router.
 *
 * The plan's §08 argument in code: the gap between a light and a heavy model on
 * the same task is roughly tenfold, so routing by step kind is a feature, not an
 * optimisation. Cached input is charged at a tenth of fresh input, which is why
 * a stable system prompt is worth real money and bot identity is prepended
 * rather than re-assembled per turn.
 *
 * Rates are published USD per million tokens. They change; this table is the one
 * place to update, and every figure derived from it is labelled an estimate.
 */

import type { BaselineReason } from './domain.js';
import type { ModelDescriptor } from './runtime.js';

export const MODEL_CATALOG: ModelDescriptor[] = [
  {
    id: 'gpt-5.6-luna',
    name: 'GPT-5.6 Luna',
    tier: 'light',
    inputUsdPerMTok: 0.2,
    outputUsdPerMTok: 1.2,
    cachedInputUsdPerMTok: 0.02,
  },
  {
    id: 'gemini-3.7-flash',
    name: 'Gemini 3.7 Flash',
    tier: 'light',
    inputUsdPerMTok: 0.75,
    outputUsdPerMTok: 3.75,
    cachedInputUsdPerMTok: 0.075,
  },
  {
    id: 'claude-sonnet-5',
    name: 'Claude Sonnet 5',
    tier: 'balanced',
    inputUsdPerMTok: 2.0,
    outputUsdPerMTok: 10.0,
    cachedInputUsdPerMTok: 0.2,
  },
  {
    id: 'gpt-5.4',
    name: 'GPT-5.4',
    tier: 'balanced',
    inputUsdPerMTok: 2.5,
    outputUsdPerMTok: 15.0,
    cachedInputUsdPerMTok: 0.25,
  },
  {
    id: 'claude-opus-5',
    name: 'Claude Opus 5',
    tier: 'heavy',
    inputUsdPerMTok: 5.0,
    outputUsdPerMTok: 25.0,
    cachedInputUsdPerMTok: 0.5,
  },
  {
    id: 'gpt-5.5',
    name: 'GPT-5.5',
    tier: 'heavy',
    inputUsdPerMTok: 5.0,
    outputUsdPerMTok: 30.0,
    cachedInputUsdPerMTok: 0.5,
  },
];

/**
 * Priced but not offered: models a key can reach and a bot can be set to,
 * which the pickers do not list. A call to one is still an honest estimate
 * rather than "cost unknown".
 */
const PRICED_ONLY: ModelDescriptor[] = [
  {
    id: 'claude-haiku-4-5',
    name: 'Claude Haiku 4.5',
    tier: 'light',
    inputUsdPerMTok: 1.0,
    outputUsdPerMTok: 5.0,
    cachedInputUsdPerMTok: 0.1,
  },
];

const BY_ID = new Map([...MODEL_CATALOG, ...PRICED_ONLY].map((m) => [m.id, m]));

/**
 * The id a model is priced under. Vendors and the services that resell them
 * echo the same model under several spellings: a date pinned on the end
 * (`claude-sonnet-5-20260514`, `gpt-5.4-2026-03-01`), a version after `@`
 * (Vertex), a `-latest` alias, a vendor in front (`anthropic/claude-sonnet-5`,
 * OpenRouter and most resellers). An exact match only would price every one
 * of those calls at "cost unknown", which is what a key through a reseller
 * reported.
 */
export function canonicalModelId(id: string): string {
  let m = id.trim().toLowerCase();
  const slash = m.lastIndexOf('/');
  if (slash >= 0) m = m.slice(slash + 1);
  // Everything from the first '@' (a Vertex version). indexOf, not /@.*$/, which is polynomial on '@@@…'.
  const at = m.indexOf('@');
  if (at >= 0) m = m.slice(0, at);
  m = m.replace(/-latest$/, '');
  m = m.replace(/-\d{8}$/, '').replace(/-\d{4}-\d{2}-\d{2}$/, '');
  return m;
}

export function findModel(id: string): ModelDescriptor | undefined {
  return BY_ID.get(id) ?? BY_ID.get(canonicalModelId(id));
}

/**
 * Cost of one model call in USD.
 *
 * Four kinds of input, each at its own rate, none counted inside another:
 * `tokensIn` fresh input; `tokensCached` read from the prompt cache;
 * `tokensCacheWrite` written into it, of which `tokensCacheWrite1h` went to
 * the one-hour cache. When the engine does not separate cached from fresh,
 * pass 0 for cached and the estimate simply runs high.
 */
export function estimateCostUsd(
  modelId: string,
  tokensIn: number,
  tokensOut: number,
  tokensCached = 0,
  tokensCacheWrite = 0,
  tokensCacheWrite1h = 0,
): number {
  const m = findModel(modelId);
  if (!m) return 0;
  const write1h = Math.min(Math.max(tokensCacheWrite1h, 0), Math.max(tokensCacheWrite, 0));
  const write5m = Math.max(tokensCacheWrite, 0) - write1h;
  const usd =
    (tokensIn / 1_000_000) * m.inputUsdPerMTok +
    (tokensOut / 1_000_000) * m.outputUsdPerMTok +
    (tokensCached / 1_000_000) * m.cachedInputUsdPerMTok +
    (write5m / 1_000_000) * (m.cacheWriteUsdPerMTok ?? m.inputUsdPerMTok * 1.25) +
    (write1h / 1_000_000) * (m.cacheWrite1hUsdPerMTok ?? m.inputUsdPerMTok * 2);
  // Round to a tenth of a cent. Sub-cent precision is noise the UI should not carry.
  return Math.round(usd * 100_000) / 100_000;
}

/** 1 AI credit = $0.01. Displayed alongside dollars because that is what the bill says. */
export function usdToCredits(usd: number): number {
  return Math.round(usd * 100 * 10) / 10;
}

export function formatUsd(usd: number): string {
  if (usd === 0) return '$0.00';
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

/* ------------------------------------------------------------------ */
/* Savings                                                             */
/* ------------------------------------------------------------------ */

/** Anything carrying a Gateway baseline: a `UsageDelta`, a `Step`, a spend row. */
export interface SavingInput {
  savingsUsd?: number | null;
  baselineReason?: BaselineReason | null;
  baselineModel?: string | null;
}

export interface SavingDescription {
  /** `saved` only when the caller named the baseline. Otherwise `vs ceiling`. */
  label: 'saved' | 'vs ceiling';
  usd: number;
  /** One sentence of disclosure, or null when the label already says enough. */
  note: string | null;
}

/**
 * How a saving may be described, given where its baseline came from.
 *
 * This function exists so the word is chosen once. Three views render savings
 * and every one of them had to answer the same question; the moment two of them
 * answer it separately, one of them starts calling a plan-ceiling comparison
 * money saved, which is the overstatement this codebase has spent days
 * removing.
 *
 * The rule: `named` is a saving, because the caller asked for a model and got a
 * cheaper one. Everything else — `plan_ceiling`, and a reason the receipt did
 * not give — is a comparison, and the model it was measured against is named
 * beside it so the reader can judge. A missing reason resolving to the
 * flattering case is precisely the bug, so it resolves to the other one.
 *
 * Returns null when there is no positive saving to describe, so callers render
 * nothing at all rather than "saved $0.00".
 */
export function describeSaving(input: SavingInput): SavingDescription | null {
  const usd = input.savingsUsd;
  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd <= 0) return null;
  if (input.baselineReason === 'named') return { label: 'saved', usd, note: null };

  const model = input.baselineModel?.trim();
  return {
    label: 'vs ceiling',
    usd,
    note: model
      ? `Measured against ${model}, the priciest model this plan allows — not a model anybody asked for.`
      : 'Measured against the priciest model this plan allows, not against a model anybody asked for.',
  };
}

/**
 * Roll several savings up into one line, then describe that.
 *
 * Summing is the easy half. The hard half is the reason, and the answer is that
 * a total is only a saving when every part of it is: one `auto` call in a run
 * of ten means the run's total is no longer measured against models anybody
 * asked for. So the reason survives the sum only when it is unanimously
 * `named`, and otherwise collapses to null — which `describeSaving` then reads
 * as the unnamed case. The rollup never picks the word itself.
 *
 * The baseline model survives on the same terms and for the same reason. A note
 * reading "measured against gpt-5.5" has to be true of the whole figure, so the
 * model is kept only when every part of that figure was measured against it and
 * dropped otherwise, leaving the wording that names none.
 */
export function combineSavings(inputs: readonly SavingInput[]): SavingDescription | null {
  let usd = 0;
  let allNamed = true;
  let model: string | null = null;
  let first = true;

  for (const input of inputs) {
    const part = input.savingsUsd;
    if (typeof part !== 'number' || !Number.isFinite(part) || part <= 0) continue;
    usd += part;
    if (input.baselineReason !== 'named') allNamed = false;
    const partModel = input.baselineModel?.trim() || null;
    model = first || model === partModel ? partModel : null;
    first = false;
  }

  if (usd <= 0) return null;
  return describeSaving({
    savingsUsd: usd,
    baselineReason: allNamed ? 'named' : null,
    baselineModel: allNamed ? null : model,
  });
}

/* ------------------------------------------------------------------ */
/* The router                                                          */
/* ------------------------------------------------------------------ */

export type StepIntent =
  /** Deciding what to do next, reading tool output, choosing a tool. */
  | 'triage'
  /** Writing a title, a summary, a routine distillation. */
  | 'summarize'
  /** The actual work the user asked for. */
  | 'work'
  /** An explicit planning turn on a hard, multi-part task. */
  | 'plan';

export interface RouterPolicy {
  primary: string;
  light: string;
  heavy?: string;
}

/**
 * Pick a model for a step.
 *
 * Kept deliberately dumb and readable. The value is in the routing existing at
 * all, not in the sophistication of the rule.
 */
export function routeModel(intent: StepIntent, policy: RouterPolicy): string {
  switch (intent) {
    case 'triage':
    case 'summarize':
      return policy.light;
    case 'plan':
      return policy.heavy ?? policy.primary;
    case 'work':
    default:
      return policy.primary;
  }
}

export const DEFAULT_MODEL_POLICY: RouterPolicy = {
  primary: 'claude-sonnet-5',
  light: 'gpt-5.6-luna',
};
