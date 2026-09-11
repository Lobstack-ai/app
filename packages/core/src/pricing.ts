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
 * The rate card in use, which starts as the table above and grows.
 *
 * It has to grow. `MODEL_CATALOG` is six ids; the engines serve thirty. Until
 * this was writable, `estimateCostUsd` returned 0 for everything outside those
 * six -- including every model the Copilot adapter had already read real prices
 * for in `toModelDescriptor`, and everything a gateway lists. A zero is
 * indistinguishable from free, so a call to an unknown model was written off
 * silently and forever. `registerModels` is how an engine's own catalogue
 * reaches the estimator instead of only the model picker.
 */
const BY_ID = new Map(MODEL_CATALOG.map((m) => [m.id, m]));

export function findModel(id: string): ModelDescriptor | undefined {
  return BY_ID.get(id);
}

/**
 * Teach the estimator about models an engine reported.
 *
 * The shipped catalogue wins on collision: it is the table the router and the
 * spend screen are calibrated against, and a provider listing that disagrees
 * about a model we already price is more likely to be a unit mix-up than news.
 * A descriptor with no usable prices is ignored rather than registered at zero.
 */
export function registerModels(models: readonly ModelDescriptor[]): void {
  for (const m of models) {
    if (!m.id || BY_ID.has(m.id)) continue;
    const priced =
      m.inputUsdPerMTok > 0 || m.outputUsdPerMTok > 0 || m.cachedInputUsdPerMTok > 0;
    if (!priced) continue;
    BY_ID.set(m.id, m);
  }
}

/** Only for tests: put the rate card back to what ships. */
export function resetModelRegistry(): void {
  BY_ID.clear();
  for (const m of MODEL_CATALOG) BY_ID.set(m.id, m);
}

/**
 * Cost of one model call in USD, or **null when the model cannot be priced**.
 *
 * `tokensIn` is the fresh (uncached) input count; `tokensCached` is billed at
 * the cache-read rate. When the engine does not separate them, pass 0 for
 * cached and the estimate simply runs high.
 *
 * Null rather than 0 for an unknown model. The difference is the difference
 * between a UI that says "we do not know what this cost" and one that says
 * "this was free" about a line that is on the bill.
 */
export function estimateCostUsd(
  modelId: string,
  tokensIn: number,
  tokensOut: number,
  tokensCached = 0,
): number | null {
  const m = BY_ID.get(modelId);
  if (!m) return null;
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

/** What a null cost is called on screen. One word, in one place. */
export const UNPRICED_LABEL = 'unpriced';

/**
 * Money, or the absence of a number for it.
 *
 * A null never renders as `$0.00`. That substitution is the bug the nullable
 * cost exists to end: it puts a currency figure next to a call nobody could
 * price, and the figure claims the call was free.
 */
export function formatUsd(usd: number | null | undefined): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return UNPRICED_LABEL;
  if (usd === 0) return '$0.00';
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

/* ------------------------------------------------------------------ */
/* Savings                                                             */
/* ------------------------------------------------------------------ */

export interface SavingDescription {
  /** `saved` only when the caller named the baseline. Otherwise `vs ceiling`. */
  label: 'saved' | 'vs ceiling';
  usd: number;
  /** One sentence of disclosure, or null when the label says enough. */
  note: string | null;
}

/**
 * How a saving may be described, given where its baseline came from.
 *
 * `savings_usd` is a subtraction and a subtraction is only honest if the reader
 * can see what the first operand was. When the caller named the model they did
 * not get, the difference is a measurement and the word for it is "saved". When
 * the caller delegated the choice and the engine measured against the priciest
 * model their plan allows, nobody asked for that comparison -- so the figure is
 * shown as "vs ceiling" and the ceiling model is named beside it.
 *
 * Returns null when there is no positive saving to describe, so callers render
 * nothing rather than "saved $0.00".
 */
export function describeSaving(input: {
  savingsUsd?: number | null;
  baselineReason?: BaselineReason | null;
  baselineModel?: string | null;
}): SavingDescription | null {
  const usd = input.savingsUsd;
  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd <= 0) return null;
  if (input.baselineReason === 'named') {
    return { label: 'saved', usd, note: null };
  }
  const model = input.baselineModel?.trim();
  return {
    label: 'vs ceiling',
    usd,
    note: model
      ? `Measured against ${model}, the priciest model this plan allows — nobody asked for that model.`
      : 'Measured against the priciest model this plan allows, not against a model anyone asked for.',
  };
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

/**
 * The word every metered router answers to for "you choose".
 *
 * Not a vendor type -- a one-word request, which an engine that cannot route
 * is free to read as "the policy's primary". It only ever leaves this file for
 * an engine that said it routes.
 */
export const DELEGATED_MODEL = 'auto';

/**
 * Which model a step should ask for, given who is better placed to choose.
 *
 * Two routers exist and they know different things.
 *
 * The local policy knows what *kind of work* this step is: a title is not the
 * user's task, a retry after a failure is not a first attempt. No gateway can
 * see that; only the caller can.
 *
 * A metered gateway knows what the local policy cannot: live prices across
 * thirty models rather than six, which of them the plan allows, and which
 * provider is answering right now. Naming a model from a stale local table
 * throws all of that away -- and it is why `routeModel` sat here with zero
 * importers while the drawer promised savings that never happened.
 *
 * So they compose by division of labour: the local policy classifies the work,
 * and where the choice is genuinely open the gateway picks the model. The
 * exception is the cheap end. `triage` and `summarize` are named deliberately,
 * for two reasons: the caller already knows these are cheap work, and a named
 * request is what produces a `named` baseline on the receipt -- a like-for-like
 * saving -- where `auto` can only ever produce a plan-ceiling comparison.
 */
export function resolveModel(
  intent: StepIntent,
  policy: RouterPolicy,
  opts: { engineRoutes: boolean },
): string {
  if (!opts.engineRoutes) return routeModel(intent, policy);
  switch (intent) {
    case 'triage':
    case 'summarize':
      return policy.light;
    case 'plan':
      // An explicit planning turn is the one place the user's own "heavy"
      // choice outranks the router: they asked for the strong model for this.
      return policy.heavy ?? DELEGATED_MODEL;
    case 'work':
    default:
      return DELEGATED_MODEL;
  }
}
