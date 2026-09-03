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

const BY_ID = new Map(MODEL_CATALOG.map((m) => [m.id, m]));

export function findModel(id: string): ModelDescriptor | undefined {
  return BY_ID.get(id);
}

/**
 * Cost of one model call in USD.
 *
 * `tokensIn` is the fresh (uncached) input count; `tokensCached` is billed at
 * the cache-read rate. When the engine does not separate them, pass 0 for
 * cached and the estimate simply runs high.
 */
export function estimateCostUsd(
  modelId: string,
  tokensIn: number,
  tokensOut: number,
  tokensCached = 0,
): number {
  const m = BY_ID.get(modelId);
  if (!m) return 0;
  const usd =
    (tokensIn / 1_000_000) * m.inputUsdPerMTok +
    (tokensOut / 1_000_000) * m.outputUsdPerMTok +
    (tokensCached / 1_000_000) * m.cachedInputUsdPerMTok;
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
