/**
 * The thinking dial (E3 in docs/specs/agent-workspace.md).
 *
 * Three settings a person can pick per message, with a default per bot:
 *
 *   Quick       -- the bot's light model. For lookups and one-liners.
 *   Deliberate  -- the bot's primary model, exactly as every run worked before
 *                  this existed. The default.
 *   Deep        -- the bot's heavy model, and extended reasoning where the
 *                  engine supports it safely.
 *
 * WHY THE DIAL MOSTLY PICKS A MODEL. Every engine with a per-request model
 * (the Lobstack Gateway, your own OpenAI or Anthropic key) can switch model
 * per turn, so that part works everywhere. Explicit reasoning is narrower:
 * OpenAI's Chat Completions refuses `reasoning_effort` alongside function
 * tools, and every bot has tools, so it is not sent; the Gateway does not
 * take a caller's reasoning setting today. Anthropic's extended thinking is
 * sent on Deep, with the thinking blocks kept so a tool loop can continue.
 * Copilot chooses for itself, so the dial is not shown on it.
 */

import type { ModelDescriptor } from './runtime.js';
import type { ModelPolicy } from './domain.js';

export type Effort = 'quick' | 'deliberate' | 'deep';
export const EFFORTS: readonly Effort[] = ['quick', 'deliberate', 'deep'];
export const DEFAULT_EFFORT: Effort = 'deliberate';

export const EFFORT_LABEL: Record<Effort, string> = { quick: 'Quick', deliberate: 'Deliberate', deep: 'Deep' };

export function isEffort(v: unknown): v is Effort {
  return v === 'quick' || v === 'deliberate' || v === 'deep';
}

/** The model a turn uses at this setting. Falls back to the primary when the policy names no light or heavy model. */
export function modelForEffort(policy: ModelPolicy, effort: Effort): string {
  if (effort === 'quick') return policy.light?.trim() || policy.primary;
  if (effort === 'deep') return policy.heavy?.trim() || policy.primary;
  return policy.primary;
}

/** Ask the engine for extended reasoning on this turn? Only Deep does. */
export function wantsReasoning(effort: Effort): boolean {
  return effort === 'deep';
}

/**
 * Anthropic models that accept `thinking`. Everything from 3.7 on does; the
 * 3.5 family and older refuse it with a 400, which would turn Deep into a
 * failed turn. A model this cannot place is treated as able, because new
 * models arrive with it and an old one is in the list below.
 */
export function anthropicSupportsThinking(model: string): boolean {
  const m = model.toLowerCase();
  if (!m.startsWith('claude')) return false;
  return !/^claude-(?:instant|2|3-(?:haiku|opus|sonnet)|3-5-|3\.5)/.test(m);
}

/** Extended-thinking budget on Deep, in tokens; `max_tokens` must exceed it. */
export const ANTHROPIC_THINKING_BUDGET = 6_000;
export const ANTHROPIC_THINKING_MAX_TOKENS = 16_000;

/**
 * "Deep is about 4× Deliberate" -- said only when both prices are known, and
 * rounded the way a person rounds. Null when there is nothing honest to say.
 */
export function effortCostHint(
  policy: ModelPolicy,
  effort: Effort,
  catalogue: readonly ModelDescriptor[],
): string | null {
  if (effort === 'deliberate') return null;
  const price = (id: string): number | null => {
    const d = catalogue.find((m) => m.id === id);
    if (!d || d.router) return null;
    const p = d.inputUsdPerMTok + d.outputUsdPerMTok;
    return p > 0 ? p : null;
  };
  const base = price(policy.primary);
  const mine = price(modelForEffort(policy, effort));
  if (base === null || mine === null) return null;
  const ratio = mine / base;
  const name = EFFORT_LABEL[effort];
  if (Math.abs(ratio - 1) < 0.15) return `${name} uses the same model as Deliberate${effort === 'deep' ? ', with more reasoning where the engine allows' : ''}.`;
  if (ratio < 1) return `${name} costs about ${ratio < 0.2 ? 'a fifth or less' : `${Math.round((1 / ratio) * 10) / 10}× less`} than Deliberate.`;
  return `${name} costs about ${ratio < 1.95 ? Math.round(ratio * 10) / 10 : Math.round(ratio)}× Deliberate.`;
}
