/**
 * Whether a bot can do the work it is set up for, and if not, what to fix.
 *
 * Built because "it doesn't actually work" was the report, and every cause of
 * it was already known to the client: the engine's sign-in, the bound repo's
 * state, each connector's last check, the budget. None of it was said in one
 * place, so the first a person heard of a broken connector was a bot quietly
 * doing less than they asked.
 *
 * A pure function of state the client already holds, rather than an RPC: the
 * answer then updates on the same events that change its inputs, and a check
 * that needed a round trip would be one more thing that can be stale.
 */
import { botRuntime, runtimeName } from './agentRuntime.js';
import { astacProgram } from './astacAgent.js';
import { bareModel, needsPlans } from './modelPick.js';
import { prettyModelName } from './modelRouting.js';
import type { BotPresence, Bot, Connector, Repo } from './domain.js';
import type { AuthStatus, ModelDescriptor } from './runtime.js';

/** Where the one button on a failing line takes the person. */
export type ReadinessFix =
  | { kind: 'engine' }
  | { kind: 'bot'; field: 'repo' | 'model' | 'budget' }
  | { kind: 'repo'; repoId: string }
  | { kind: 'connector'; connectorId: string };

/**
 * - `ok`: nothing to do.
 * - `warn`: works, but less than the person probably expects.
 * - `block`: the bot cannot do this part of its job at all.
 */
export type ReadinessLevel = 'ok' | 'warn' | 'block';

export interface ReadinessItem {
  /** Stable, for React keys and tests. Connectors add their id. */
  key: string;
  level: ReadinessLevel;
  /** Short: what this line is about. */
  label: string;
  /** One sentence, plain words, what is true now. */
  detail: string;
  /** What the button does. Null when there is nothing to press. */
  fix: ReadinessFix | null;
  /** The button's words. Null exactly when `fix` is. */
  fixLabel: string | null;
}

export interface ReadinessInput {
  bot: Bot;
  auth: AuthStatus | null;
  models: ModelDescriptor[];
  /**
   * The workspace's repositories, or null while the client has not got the
   * list yet. Null is not "none": a bound repository missing from a list that
   * has not arrived is unknown, not removed, and saying "removed" there is how
   * every bound bot looked broken for its first seconds after a cold start.
   */
  repos: Repo[] | null;
  connectors: Connector[];
  presence: BotPresence | undefined;
  /**
   * What pays for this agent's model, in the words of Settings › Models and
   * Plans: a plan, a key, the model on this computer. Being logged in to
   * Lobstack is only one way of several. Absent when nothing does, or when it
   * isn't known yet.
   */
  paidBy?: string | null | undefined;
}

export function botReadiness(input: ReadinessInput): ReadinessItem[] {
  const { bot, auth, models, repos, connectors, presence } = input;
  const items: ReadinessItem[] = [];

  // The engine first: nothing below it matters when no model will answer.
  if (!auth) {
    items.push(item('engine', 'warn', 'AI account', 'Still checking your AI account.', null, null));
  } else if (!auth.authenticated && input.paidBy) {
    items.push(item('engine', 'ok', 'AI account', input.paidBy, null, null));
  } else if (!auth.authenticated) {
    items.push(
      item(
        'engine',
        'block',
        'AI account',
        auth.detail.trim() || 'No AI account is logged in, so no agent can answer.',
        { kind: 'engine' },
        'Choose an AI account',
      ),
    );
  } else {
    items.push(item('engine', 'ok', 'AI account', auth.detail.trim() || 'Logged in.', null, null));
  }

  // The model. An empty list means the engine has not said what it offers,
  // which is not evidence the choice is wrong.
  const runtime = botRuntime(bot);
  const primary = (runtime ?? bot.modelPolicy.primary).trim();
  if (astacProgram(runtime)) {
    items.push(item('model', 'ok', 'Runtime', 'Astac', null, null));
  } else if (runtime) {
    // Another agent program runs it, with its own model setting: say which, not a model.
    const m = models.find((x) => x.id === runtime);
    items.push(
      models.length > 0 && !m
        ? item('model', 'warn', 'Runtime', `${runtime.slice(4)} isn’t available on this computer.`, { kind: 'bot', field: 'model' }, 'Choose a runtime')
        : item('model', 'ok', 'Runtime', m ? runtimeName(m) : runtime.slice(4), null, null),
    );
  } else if (!primary) {
    items.push(
      item('model', 'block', 'Model', 'No model is chosen.', { kind: 'bot', field: 'model' }, 'Choose a model'),
    );
  } else if (needsPlans(primary)) {
    /* What runs it is worked out from the person's plans when it starts, not from this engine's list. */
    items.push(item('model', 'ok', 'Model', models.find((m) => m.id === bareModel(primary))?.name ?? prettyModelName(primary), null, null));
  } else if (models.length > 0 && !models.some((m) => m.id === primary)) {
    items.push(
      item(
        'model',
        'warn',
        'Model',
        `${primary} is not offered by this engine.`,
        { kind: 'bot', field: 'model' },
        'Choose a model',
      ),
    );
  } else {
    const name = models.find((m) => m.id === primary)?.name ?? primary;
    items.push(item('model', 'ok', 'Model', name, null, null));
  }

  if (bot.repoId) {
    const repo = repos?.find((r) => r.id === bot.repoId);
    if (!repos) {
      items.push(item('repo', 'warn', 'Repository', 'Still checking the repository.', null, null));
    } else if (!repo) {
      items.push(
        item(
          'repo',
          'block',
          'Repository',
          'The repository this agent was given has been removed.',
          { kind: 'bot', field: 'repo' },
          'Choose a repository',
        ),
      );
    } else if (repo.state === 'error') {
      items.push(
        item(
          'repo',
          'block',
          'Repository',
          `${repo.name} could not be fetched${repo.error ? `: ${firstLine(repo.error)}` : '.'}`,
          { kind: 'repo', repoId: repo.id },
          'Fix repository',
        ),
      );
    } else if (repo.state !== 'ready') {
      items.push(item('repo', 'warn', 'Repository', `${repo.name} is still downloading.`, null, null));
    } else {
      items.push(item('repo', 'ok', 'Repository', `Works in ${repo.name} (${repo.defaultBranch}).`, null, null));
    }
  }

  for (const id of bot.connectorIds) {
    const c = connectors.find((x) => x.id === id);
    if (!c) continue; // A removed connector drops out of the prompt too.
    items.push(connectorItem(c));
  }

  if (presence?.budgetPaused) {
    items.push(
      item(
        'budget',
        'block',
        'Budget',
        `Paused: this month's spend reached the $${bot.budgetUsd.toFixed(2)} cap.`,
        { kind: 'bot', field: 'budget' },
        'Raise the cap',
      ),
    );
  }

  return items;
}

function connectorItem(c: Connector): ReadinessItem {
  const key = `connector:${c.id}`;
  const fix: ReadinessFix = { kind: 'connector', connectorId: c.id };
  if (c.status === 'unconfigured') {
    return item(key, 'block', c.label, 'Needs setting up before the agent can use it.', fix, 'Set up');
  }
  switch (c.checkOutcome) {
    case 'reachable':
      return item(key, 'ok', c.label, 'Connected.', null, null);
    case 'auth_failed':
      return item(key, 'block', c.label, 'Its login or token was refused.', fix, 'Fix Login');
    case 'unreachable':
      return item(key, 'block', c.label, 'Could not be reached.', fix, 'Test again');
    case 'misconfigured':
      return item(key, 'block', c.label, c.statusMessage ? firstLine(c.statusMessage) : 'Its settings are incomplete.', fix, 'Fix settings');
    default:
      if (c.status === 'error') {
        return item(key, 'block', c.label, c.statusMessage ? firstLine(c.statusMessage) : 'Not working.', fix, 'Fix');
      }
      return item(key, 'warn', c.label, 'Not tested yet.', fix, 'Test connection');
  }
}

/** The worst level present, for a summary dot. */
export function readinessLevel(items: readonly ReadinessItem[]): ReadinessLevel {
  if (items.some((i) => i.level === 'block')) return 'block';
  if (items.some((i) => i.level === 'warn')) return 'warn';
  return 'ok';
}

function item(
  key: string,
  level: ReadinessLevel,
  label: string,
  detail: string,
  fix: ReadinessFix | null,
  fixLabel: string | null,
): ReadinessItem {
  return { key, level, label, detail, fix, fixLabel };
}

function firstLine(s: string): string {
  const line = s.split('\n').find((l) => l.trim()) ?? '';
  return line.length > 160 ? `${line.slice(0, 157)}…` : line;
}
