/**
 * Which model the `local` engine serves, for an agent that names one.
 *
 * An agent's model policy is stored as cloud ids (`claude-sonnet-5`,
 * `gpt-5.6-luna`), because that is what every engine but this one serves and
 * what a person who switches back to the cloud expects to find. The local
 * engine serves whatever is installed on this computer, so it maps those ids
 * here, at the moment of the call, instead of rewriting the agent: turning
 * local off again leaves every agent exactly as it was.
 *
 * Pure, so the engine, the daemon and the tests agree.
 */

import { findModel, type RouterPolicy } from './pricing.js';
import type { CostBasis } from './runtime.js';

/** The local policy: one model for each tier. All three are the same model until a second one is installed. */
export type LocalModelPolicy = Required<RouterPolicy>;

/**
 * Primary, light and heavy, all pointed at the installed model unless a
 * lighter or heavier one is named. Blank names fall back to `installed`.
 */
export function localModelPolicy(installed: string, opts: { light?: string; heavy?: string } = {}): LocalModelPolicy {
  const primary = installed.trim();
  return {
    primary,
    light: opts.light?.trim() || primary,
    heavy: opts.heavy?.trim() || primary,
  };
}

/**
 * The model to ask the local server for, given the one the agent named.
 *
 * - A model the server lists is used as it is: a person who picked a local
 *   model for this agent gets that model.
 * - Anything else (a cloud id, a model removed since) maps by its tier: a
 *   light cloud model to the policy's light model, a heavy one to heavy,
 *   everything else -- unknown ids included -- to primary.
 * - A policy model the server does not list falls back to primary, then to
 *   the first model the server lists.
 * - With no policy model at all (nothing configured yet), the first model the
 *   server lists, so a fresh install answers rather than asking the server for
 *   a model it never had.
 *
 * Returns '' only when there is nothing to serve: no policy and no listed model.
 */
export function mapToLocalModel(requested: string, policy: LocalModelPolicy | null, served: readonly string[]): string {
  const asked = requested.trim();
  if (asked && served.includes(asked)) return asked;
  const fallback = served[0] ?? '';
  if (!policy || !policy.primary) return fallback;
  const tier = asked ? findModel(asked)?.tier : undefined;
  const pick = tier === 'light' ? policy.light : tier === 'heavy' ? policy.heavy : policy.primary;
  // A policy model the server does not list (renamed, removed) would be refused
  // by a server that checks; one it does list wins. An empty list means the
  // server could not be asked, so the policy is all there is to go on.
  if (served.length > 0 && !served.includes(pick)) return served.includes(policy.primary) ? policy.primary : fallback;
  return pick;
}

/** What a cost from the local engine says on screen, everywhere: Run view, run card, receipt, Spend. */
export const LOCAL_COST_LABEL = 'Local · free';

/**
 * Whether a run's model calls all ran on this computer: at least one model
 * call, and every one priced `local`. Then its cost is a true $0 and the
 * screen says "Local · free" instead of "$0.00", which would read as a
 * missing figure.
 */
export function ranLocally(steps: readonly { model?: string | null; costBasis?: CostBasis | null }[]): boolean {
  const calls = steps.filter((s) => s.model && s.costBasis);
  return calls.length > 0 && calls.every((s) => s.costBasis === 'local');
}
