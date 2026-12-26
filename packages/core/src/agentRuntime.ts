/**
 * Runtime and model: two questions, two fields (docs/design/run-any-agent.md).
 *
 *   Runtime = what runs your agent. Lobstack, GitHub Copilot, your own key,
 *             or another agent program (Claude Code, Codex, ...).
 *   Model   = which brain inside that runtime. Only a runtime that offers a
 *             choice of models has one to pick.
 *
 * Until migration 60 another agent program was picked as the agent's "model"
 * (`modelPolicy.primary` = `acp:<id>`), so the model picker mixed things that
 * answer questions with things that run whole agents. Now it has a field of
 * its own, `Bot.runtime`, and these helpers are the one place the two are
 * told apart, so the store, the daemon and the window agree.
 *
 * THE WIRE KEEPS THE OLD SPELLING
 *
 * The engines (runtime multiplex.ts) still route by the session's model id,
 * `acp:<id>` included: that is `engineModel`. The sync and pack wires write
 * a bot with an outside runtime the old way too (`legacyModelPolicy`), so a
 * Lobstack from before this change on another computer keeps running that
 * agent where it ran. Reading either back goes through `normalizeBotRuntime`.
 */

import type { Bot, ModelPolicy } from './domain.js';
import type { ModelDescriptor, RuntimeEngine } from './runtime.js';
import { DEFAULT_MODEL_POLICY } from './pricing.js';
import { isOutsideAgentModel } from './outsideAgent.js';
import { astacProgram } from './astacAgent.js';
import { modelForEffort, type Effort } from './effort.js';
import { wireModel } from './modelPick.js';

/** The account runtimes: the daemon's own engine, set for the whole workspace in Settings › Runtime. */
export type AccountRuntime = 'lobstack' | 'copilot' | 'byok';

/**
 * A runtime value as stored on an agent: null for the workspace's, or an
 * outside agent's `acp:<id>`, or an Astac program's `astac:<Name>`. Anything
 * else is not a runtime and reads as null.
 */
export function cleanRuntime(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (astacProgram(s)) return s;
  return isOutsideAgentModel(s) && /^acp:[a-z0-9][a-z0-9-]{0,63}$/.test(s) ? s : null;
}

/**
 * What runs this agent: its outside agent's `acp:<id>`, or null for the
 * workspace's runtime. Reads the old spelling too (an outside agent in
 * `modelPolicy.primary`), for a bot that has not been through the store yet.
 */
export function botRuntime(bot: Pick<Bot, 'modelPolicy'> & { runtime?: string | null }): string | null {
  return cleanRuntime(bot.runtime) ?? cleanRuntime(bot.modelPolicy?.primary);
}

/** A model slot that names something that runs whole agents, not a model. */
const runsAgents = (id: string | null | undefined): boolean => isOutsideAgentModel(id) || astacProgram(id) !== null;

/** A model policy with any outside agent taken out, each slot put back to the default model. */
function withoutOutsideAgents(policy: ModelPolicy): ModelPolicy {
  const out: ModelPolicy = {
    primary: runsAgents(policy.primary) ? DEFAULT_MODEL_POLICY.primary : policy.primary,
    light: runsAgents(policy.light) ? DEFAULT_MODEL_POLICY.light : policy.light,
  };
  if (policy.heavy !== undefined && !runsAgents(policy.heavy)) out.heavy = policy.heavy;
  return out;
}

/**
 * A bot in today's shape: an outside agent in its model policy moves to
 * `runtime` (migration 60), and the policy's slots go back to the default
 * models. Same bot, same behaviour: what runs it is unchanged, and the
 * models are only read again once the runtime is set back to the workspace's.
 * Returns the same object when there is nothing to move.
 */
export function normalizeBotRuntime<B extends Pick<Bot, 'modelPolicy'> & { runtime?: string | null }>(bot: B): B {
  const policy = bot.modelPolicy;
  const stored = cleanRuntime(bot.runtime);
  const legacy = policy ? runsAgents(policy.primary) || runsAgents(policy.light) || runsAgents(policy.heavy) : false;
  if (!legacy && (bot.runtime ?? null) === stored) return bot;
  const runtime = stored ?? (policy && runsAgents(policy.primary) ? cleanRuntime(policy.primary) : null);
  return { ...bot, runtime, ...(policy ? { modelPolicy: withoutOutsideAgents(policy) } : {}) };
}

/**
 * The model id this agent's engine is handed for a turn: its outside agent's
 * `acp:<id>` (which routes it to that agent), else the model for this effort.
 */
export function engineModel(bot: Pick<Bot, 'modelPolicy'> & { runtime?: string | null }, effort: Effort = 'deliberate'): string {
  return botRuntime(bot) ?? (bot.modelPolicy ? modelForEffort(bot.modelPolicy, effort) : '');
}

/**
 * The model policy as the sync and pack wires carry it: an outside runtime in
 * `primary`, the way every Lobstack before migration 60 reads it.
 */
export function legacyModelPolicy(bot: Pick<Bot, 'modelPolicy'> & { runtime?: string | null }): ModelPolicy {
  const runtime = botRuntime(bot);
  const { primary, light, heavy } = bot.modelPolicy;
  const policy: ModelPolicy = { ...bot.modelPolicy, primary: wireModel(primary), light: wireModel(light), ...(heavy !== undefined ? { heavy: wireModel(heavy) } : {}) };
  return runtime ? { ...policy, primary: runtime } : policy;
}

/**
 * What a model picker lists for an agent on this runtime: the account's real
 * models for the workspace's runtime, and nothing for an outside agent, which
 * has no list of its own here ("Uses <name>'s own model setting"). Outside
 * agents are never models, so they are never in it.
 */
export function modelsForRuntime(models: readonly ModelDescriptor[], runtime: string | null): ModelDescriptor[] {
  if (cleanRuntime(runtime)) return [];
  return models.filter((m) => !m.outsideAgent);
}

/** The outside agents in a catalogue, in its order: what Settings › Runtime lists under the accounts. */
export function outsideRuntimes(models: readonly ModelDescriptor[]): ModelDescriptor[] {
  return models.filter((m) => m.outsideAgent === true);
}

/** An outside agent's plain name: "Claude Code", without the picker's old "(your login)". */
export function runtimeName(m: Pick<ModelDescriptor, 'name'>): string {
  // Plain string work, not a regex: a `\s*` before the suffix backtracks badly on long runs of spaces.
  const name = m.name.trim();
  const suffix = '(your login)';
  return name.toLowerCase().endsWith(suffix) ? name.slice(0, -suffix.length).trim() : name;
}

/** The account runtimes' names, as every surface says them. */
export const ACCOUNT_RUNTIME_NAME: Record<AccountRuntime, string> = {
  lobstack: 'Lobstack',
  copilot: 'GitHub Copilot',
  byok: 'Your own API key',
};

/** An engine's runtime name, or null for one that is not an account runtime (the mock, say). */
export function accountRuntimeName(engine: RuntimeEngine | string | null | undefined): string | null {
  if (engine === 'local') return LOCAL_RUNTIME_NAME;
  return engine === 'lobstack' || engine === 'copilot' || engine === 'byok' ? ACCOUNT_RUNTIME_NAME[engine] : null;
}

/** The local engine's name on screen: an open model on this computer. */
export const LOCAL_RUNTIME_NAME = 'On this computer';

/**
 * Who bills a runtime's use, in the words the Runtime list and the Brain tab
 * use. An outside agent is never "free": its maker bills the person's own
 * account, which Lobstack never sees.
 */
export function runtimeBilling(runtime: AccountRuntime | { vendor?: string | null }): string {
  if (runtime === 'lobstack') return 'Billed by Lobstack';
  if (runtime === 'copilot') return 'Uses your GitHub Copilot plan';
  if (runtime === 'byok') return 'Billed by the key’s provider';
  const v = runtime.vendor?.trim();
  return v ? `Uses your ${v} account` : 'Uses your own account with it';
}
