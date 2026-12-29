import {
  ACCOUNT_RUNTIME_NAME,
  OWN_ACCOUNT_COST,
  astacProgram,
  outsideAgentId,
  outsideRuntimes,
  runtimeName,
  type AccountRuntime,
  type AuthStatus,
  type ModelDescriptor,
  type ProviderView,
  type RuntimeEngine,
} from '@harness/core';
import type { RuntimeMarkSlug } from './runtimeMarks.js';

/*
 * What Settings › Runtime and an agent's Brain tab list, without
 * React (docs/design/run-any-agent.md). One row per runtime: a mark, a name,
 * at most one short plain line, and a status only when it matters.
 *
 * Copy rules (Brandon, 2026-12-09): no "CLI", "ACP", "engine" or "outside
 * agent" anywhere a person reads. Technical detail (what the account said,
 * paths, hosts) lives behind a row's Details.
 */

export type RuntimeStatus = 'signed_in' | 'ready' | 'needs_sign_in' | 'not_installed' | 'not_set_up' | 'error';

export const STATUS_WORDS: Record<RuntimeStatus, string> = {
  signed_in: 'Logged in',
  ready: 'Ready',
  needs_sign_in: 'Needs you to log in',
  not_installed: 'Not installed',
  not_set_up: 'Not set up',
  error: 'Error',
};

export interface RuntimeRow {
  /** `lobstack` | `copilot` | `byok` for an account; `acp:<id>` for another agent program. */
  id: AccountRuntime | string;
  kind: 'account' | 'agent';
  name: string;
  /** The one plain line under the name. */
  line: string;
  /** Lobstack's own mark, a brand mark, or an initials tile. */
  mark: { kind: 'lobstack' } | { kind: 'key' } | { kind: 'brand'; slug: RuntimeMarkSlug } | { kind: 'initials'; text: string };
  /** Null: nothing worth saying. */
  status: RuntimeStatus | null;
  /** One plain line for an error or a sign-in, from what it last said. */
  reason?: string;
  /** The workspace's runtime: every agent without one of its own runs on it. Never one that can't run here (`settleDefault`). */
  isDefault: boolean;
  /** Picked as the workspace's runtime, but not installed or set up here yet: its row offers the setup instead of "Default". */
  pickedNotReady?: boolean;
  /** An agent program Lobstack installs on first use, after a yes: about how big. */
  installSizeMb?: number;
  /** Where to get one Lobstack can't install. */
  installUrl?: string;
  /** How its setup is said, when it isn't a sign-in (Hermes: "Set up", your own model account). */
  setup?: AgentSetupWords;
  /** In preview: it can do some things without asking first, so it never says it asks first. */
  preview?: boolean;
  /**
   * GitHub Copilot is one row (Brandon, 2026-12-11: "there's only need for
   * one type of Copilot"): the account runtime, with GitHub's own Copilot
   * program behind it for agents that run on it (`acp:copilot`). Set on the
   * account row only.
   */
  agent?: RuntimeRow;
}

/** The account runtimes' lines and marks. */
const ACCOUNTS: Record<AccountRuntime, Pick<RuntimeRow, 'line' | 'mark'>> = {
  lobstack: { line: 'Your Lobstack account, on a paid plan', mark: { kind: 'lobstack' } },
  copilot: { line: 'Uses your GitHub Copilot plan', mark: { kind: 'brand', slug: 'githubcopilot' } },
  byok: { line: 'OpenAI, Anthropic, xAI, Gemini or any compatible host', mark: { kind: 'key' } },
};

/** How an agent's setup is said in Settings, where it isn't a sign-in to a vendor's account. */
export interface AgentSetupWords {
  /** The button: "Sign in", "Set up". */
  button: string;
  /** Where Lobstack installs it from, after "Lobstack downloads it from". */
  from: string;
  /** What it runs on, after the install's question. */
  account: string;
  /** What it needs when it isn't set up yet. */
  needs: string;
  /** The quiet line under its setup: whose account, and what it asks about. */
  about: string;
}

/** The usual words: a vendor's account, an npm package. */
export const SIGN_IN_WORDS: AgentSetupWords = {
  button: 'Log in',
  from: 'npm',
  account: 'It signs in with your own account; Lobstack never sees your password.',
  needs: 'It needs you to log in.',
  about: 'It signs in with your own account; Lobstack never sees your password. It asks before it changes anything, like every agent, and you can undo what it changed.',
};

/**
 * Another agent program's name and line, where its own name or the catalogue's
 * would be jargon. Not listed: its catalogue name and "Uses your own account".
 */
const AGENTS: Record<string, { name?: string; line: string; brand?: RuntimeMarkSlug; setup?: AgentSetupWords; preview?: boolean }> = {
  'claude-code': { line: 'Uses your Claude subscription', brand: 'claude' },
  codex: { line: 'Uses your ChatGPT plan', brand: 'openai' },
  gemini: { name: 'Gemini', line: 'Uses your Google account', brand: 'googlegemini' },
  // The same name as the account runtime: it is the same Copilot, and Settings shows it as one row (`withCopilotMerged`).
  copilot: { name: 'GitHub Copilot', line: 'Uses your GitHub Copilot plan', brand: 'githubcopilot' },
  hermes: {
    name: 'Hermes',
    // Brandon's call: Hermes runs on the person's own model account, never one billed through Lobstack.
    line: 'Runs on your own model account',
    brand: 'hermes',
    /*
     * In preview: Hermes runs its own commands, and asks Lobstack only before
     * an edit or a command it rates as risky itself (hermes-agent 0.19.0,
     * tools/approval.py). Its ACP mode has no setting that makes every command
     * ask, nor one that turns its own tools off, so Lobstack can't promise it
     * asks first (the 12-15 rule: deletes, sends and anything that can't be
     * undone always ask).
     */
    preview: true,
    setup: {
      button: 'Set up',
      from: 'Python’s package index, with the Python on this computer,',
      account: 'It runs on your own model account, which you choose when you set it up; Lobstack never sees its key.',
      needs: 'It needs you to choose the model account it runs on.',
      // Hermes asks before an edit and a command it rates as risky, not before every command (its own rule).
      about: 'In preview: it asks before it edits a file, but runs some commands without asking. Every one is on the receipt, and Undo puts back the files they changed. It runs on your own model account; Lobstack never sees its key.',
    },
  },
  opencode: { line: 'Uses the provider you set up in OpenCode', brand: 'opencode' },
  'qwen-code': { line: 'Uses your Qwen account', brand: 'qwen' },
  cline: { line: 'Uses the provider you set up in Cline', brand: 'cline' },
  kimi: { line: 'Uses your Kimi account', brand: 'kimi' },
  'codebuddy-code': { line: 'Uses your CodeBuddy account', brand: 'codebuddy' },
  cursor: { line: 'Uses your Cursor plan', brand: 'cursor' },
  'mistral-vibe': { line: 'Uses your Mistral account', brand: 'mistralai' },
  junie: { line: 'Uses your JetBrains account', brand: 'jetbrains' },
};

/** An agent program's name by its id: `hermes` is Hermes. */
export const agentName = (id: string): string => AGENTS[id]?.name ?? NAMES[id] ?? id;
const NAMES: Record<string, string> = { opencode: 'OpenCode', cursor: 'Cursor', cline: 'Cline', junie: 'Junie', kimi: 'Kimi Code', 'qwen-code': 'Qwen Code', 'codebuddy-code': 'CodeBuddy Code', 'claude-code': 'Claude Code', codex: 'Codex', 'grok-build': 'Grok Build', 'mistral-vibe': 'Mistral Vibe', amp: 'Amp', devin: 'Devin', kiro: 'Kiro', auggie: 'Auggie', qoder: 'Qoder', autohand: 'Autohand Code', stakpak: 'Stakpak' };

/** Two letters for a tile: "Qwen Code" → "QC", "pi" → "PI". */
export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  const two = words.length > 1 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? '?').slice(0, 2);
  return two.toUpperCase();
}

/** An account runtime's status: only the one running now can be checked; the others say what is set up. */
function accountStatus(
  runtime: AccountRuntime,
  engine: RuntimeEngine | string | null,
  auth: AuthStatus | null,
  provider: ProviderView | null,
): { status: RuntimeStatus | null; reason?: string } {
  if (engine === runtime) {
    if (auth?.authenticated) return { status: runtime === 'lobstack' ? 'signed_in' : 'ready' };
    return { status: 'needs_sign_in', ...(auth?.detail ? { reason: auth.detail } : {}) };
  }
  if (runtime === 'lobstack') return provider?.lobstack.hasKey ? { status: 'signed_in' } : { status: null };
  if (runtime === 'byok') return provider?.byok.hasKey ? { status: 'ready' } : { status: 'not_set_up' };
  return { status: null };
}

/** An agent program's status, from the catalogue: an error or a sign-in it asked for wins over "installed". */
function agentStatus(m: ModelDescriptor): { status: RuntimeStatus | null; reason?: string } {
  if (m.agentProblem?.kind === 'error') return { status: 'error', reason: m.agentProblem.reason };
  if (m.agentProblem?.kind === 'sign_in') return { status: 'needs_sign_in' };
  if (m.notInstalled) return { status: 'not_installed' };
  return { status: null };
}

/** The account rows, Lobstack first. */
export function accountRows(input: {
  engine: RuntimeEngine | string | null;
  auth: AuthStatus | null;
  provider: ProviderView | null;
}): RuntimeRow[] {
  /* The engine running now; when that isn't an account (the demo engine), the one Settings has chosen. */
  const isAccount = input.engine === 'lobstack' || input.engine === 'copilot' || input.engine === 'byok';
  const chosen = isAccount ? input.engine : (input.provider?.configured ?? null);
  return (['lobstack', 'copilot', 'byok'] as const).map((id) => ({
    id,
    kind: 'account' as const,
    name: ACCOUNT_RUNTIME_NAME[id],
    ...ACCOUNTS[id],
    ...accountStatus(id, input.engine, input.auth, input.provider),
    isDefault: chosen === id,
  }));
}

/** The other agent programs, in the catalogue's order. */
export function agentRows(models: readonly ModelDescriptor[]): RuntimeRow[] {
  return outsideRuntimes(models).map((m) => {
    const id = outsideAgentId(m.id) ?? m.id;
    const known = AGENTS[id];
    const name = known?.name ?? runtimeName(m);
    return {
      id: m.id,
      kind: 'agent' as const,
      name,
      line: known?.line ?? 'Uses your own account with it',
      mark: known?.brand ? { kind: 'brand' as const, slug: known.brand } : { kind: 'initials' as const, text: initials(name) },
      ...agentStatus(m),
      isDefault: false,
      ...(m.installSizeMb ? { installSizeMb: m.installSizeMb } : {}),
      ...(m.installUrl ? { installUrl: m.installUrl } : {}),
      ...(known?.setup ? { setup: known.setup } : {}),
      ...(known?.preview ? { preview: true } : {}),
    };
  });
}

/** The Copilot program's runtime id: GitHub's own Copilot, run for one agent. */
export const COPILOT_AGENT_RUNTIME = 'acp:copilot';

/**
 * Settings' list: the account rows, then the other programs, with GitHub
 * Copilot's program folded into the GitHub Copilot account row. Nothing
 * stored changes: an agent set to either keeps running exactly as before.
 * The row's status is the account's when it has one to say, else the
 * program's (not installed, needs sign-in).
 */
export function withCopilotMerged(accounts: readonly RuntimeRow[], agents: readonly RuntimeRow[]): { accounts: RuntimeRow[]; agents: RuntimeRow[] } {
  const program = agents.find((a) => a.id === COPILOT_AGENT_RUNTIME);
  if (!program) return { accounts: [...accounts], agents: [...agents] };
  return {
    accounts: accounts.map((r) => {
      if (r.id !== 'copilot') return r;
      const fromProgram = r.status === null ? { status: program.status, ...(program.reason ? { reason: program.reason } : {}) } : {};
      return { ...r, ...fromProgram, agent: program };
    }),
    agents: agents.filter((a) => a.id !== COPILOT_AGENT_RUNTIME),
  };
}

/** A status that means the runtime can't run on this computer yet. */
export const cannotRunYet = (status: RuntimeStatus | null): boolean => status === 'not_installed' || status === 'not_set_up';

/**
 * "Default" only on the runtime that can actually run the workspace's agents.
 * The one picked in Settings, when it isn't installed (GitHub Copilot without
 * its program) or set up (your own key with no key), is not the default: its
 * row says so and offers its setup (Settings › Runtime, 2026-12-15: a row read
 * "Not installed" and "Default" at once). Run after `withCopilotMerged`, which
 * is where the Copilot row learns its program isn't installed.
 */
export function settleDefault(accounts: readonly RuntimeRow[]): RuntimeRow[] {
  return accounts.map((r) => (r.isDefault && cannotRunYet(r.status) ? { ...r, isDefault: false, pickedNotReady: true } : r));
}

/** The runtime's name for an agent, as the Brain tab and the readiness list say it. */
export function runtimeLabel(runtime: string | null, models: readonly ModelDescriptor[], engine: RuntimeEngine | string | null): string {
  if (!runtime) {
    const name = engine === 'lobstack' || engine === 'copilot' || engine === 'byok' ? ACCOUNT_RUNTIME_NAME[engine] : 'this workspace’s';
    return `Workspace default (${name})`;
  }
  const row = agentRows(models).find((r) => r.id === runtime);
  return row?.name ?? runtime.slice(4);
}

/*
 * "Who does the work" (the composer's runtime chip, approved design
 * 2026-12-15): the runtimes one agent can run on, in the words the menu,
 * the approvals and the receipts use. Lobstack is the workspace's own and
 * bills through Lobstack; every other agent runs on the person's own plan
 * (Brandon's call: outside agents are never billed by Lobstack). Only these
 * are offered in the menu; the rest stay in Settings › Runtime.
 */

/** The outside agents the menu offers, by catalogue id, in the menu's order. */
const WORK: Record<string, { name: string; line: string; plan: string }> = {
  'claude-code': { name: 'Claude', line: 'Anthropic’s coding agent · Runs on your Claude plan', plan: 'Claude plan' },
  codex: { name: 'Codex', line: 'OpenAI’s coding agent · Runs on your ChatGPT plan', plan: 'ChatGPT plan' },
  copilot: { name: 'Copilot', line: 'GitHub’s coding agent · Runs on your GitHub plan', plan: 'GitHub plan' },
  hermes: { name: 'Hermes', line: 'Nous Research’s open agent · Preview · Runs on your own model account', plan: OWN_ACCOUNT_COST },
};

/** The workspace's own runtime, as the menu says it. */
const OWN_LINES: Record<AccountRuntime, string> = {
  lobstack: 'Picks the right model for each job · Through Lobstack · pay as you go',
  copilot: 'Uses your GitHub Copilot plan',
  byok: 'Billed by the key’s provider',
};

export interface WorkChoice {
  /** What the agent's own runtime is set to for this one: null is the workspace's. */
  runtime: string | null;
  name: string;
  line: string;
  mark: RuntimeRow['mark'];
  /** An agent program that is not installed or signed in: choosing it goes through its setup. */
  needsSetup: boolean;
}

const isAccount = (engine: string | null | undefined): engine is AccountRuntime =>
  engine === 'lobstack' || engine === 'copilot' || engine === 'byok';

/** The workspace's account runtime: the engine running, else the one Settings chose, else Lobstack. */
export function workspaceRuntime(engine: string | null | undefined, provider?: ProviderView | null): AccountRuntime {
  if (isAccount(engine)) return engine;
  const chosen = provider?.configured;
  return isAccount(chosen) ? chosen : 'lobstack';
}

/**
 * The menu's rows: the workspace's own runtime first, then the outside agents
 * the catalogue offers, in the design's order. `current` (the agent's own
 * runtime) is always listed, even when it is one the menu does not name.
 */
export function workChoices(models: readonly ModelDescriptor[], own: AccountRuntime, current: string | null = null): WorkChoice[] {
  const rows = agentRows(models);
  const first: WorkChoice = {
    runtime: null,
    name: ACCOUNT_RUNTIME_NAME[own],
    line: OWN_LINES[own],
    mark: ACCOUNTS[own].mark,
    needsSetup: false,
  };
  const picked = rows.filter((r) => {
    const id = outsideAgentId(r.id) ?? r.id;
    return id in WORK || r.id === current;
  });
  const order = Object.keys(WORK);
  const rank = (r: RuntimeRow): number => {
    const i = order.indexOf(outsideAgentId(r.id) ?? r.id);
    return i < 0 ? order.length : i;
  };
  return [
    first,
    ...picked
      .sort((a, b) => rank(a) - rank(b))
      .map((r) => {
        const known = WORK[outsideAgentId(r.id) ?? r.id];
        return {
          runtime: r.id,
          name: known?.name ?? r.name,
          line: known?.line ?? r.line,
          mark: r.mark,
          needsSetup: r.status === 'not_installed' || r.status === 'needs_sign_in' || r.status === 'error',
        };
      }),
  ];
}

/** A runtime's short name: "Lobstack", "Claude", "Codex". */
export function workName(runtime: string | null, models: readonly ModelDescriptor[], own: AccountRuntime): string {
  if (!runtime) return ACCOUNT_RUNTIME_NAME[own];
  if (astacProgram(runtime)) return 'Astac';
  const known = WORK[outsideAgentId(runtime) ?? ''];
  if (known) return known.name;
  return agentRows(models).find((r) => r.id === runtime)?.name ?? runtimeName({ name: outsideAgentId(runtime) ?? runtime });
}

/** The maker's mark for an outside agent (`claude-code`), when it has one. */
export const runtimeBrand = (agentId: string | null): RuntimeMarkSlug | undefined => AGENTS[agentId ?? '']?.brand;

/** A runtime's mark, for a badge or a receipt. */
export function workMark(runtime: string | null, models: readonly ModelDescriptor[], own: AccountRuntime): RuntimeRow['mark'] {
  if (!runtime) return ACCOUNTS[own].mark;
  if (astacProgram(runtime)) return { kind: 'initials', text: 'As' };
  const row = agentRows(models).find((r) => r.id === runtime);
  if (row) return row.mark;
  const brand = AGENTS[outsideAgentId(runtime) ?? '']?.brand;
  return brand ? { kind: 'brand', slug: brand } : { kind: 'initials', text: initials(outsideAgentId(runtime) ?? runtime) };
}

/**
 * The plan a run was paid from, said in place of a price: "Claude plan",
 * "ChatGPT plan", "GitHub plan". Null when Lobstack (or the person's own key)
 * billed it, and the receipt shows the dollars.
 */
export function workPlan(runtime: string | null, own: AccountRuntime): string | null {
  /* A program costs nothing to run; what it asks a model is on the workspace's own account. */
  if (runtime && !astacProgram(runtime)) return WORK[outsideAgentId(runtime) ?? '']?.plan ?? OWN_ACCOUNT_COST;
  return own === 'copilot' ? 'GitHub plan' : null;
}

/**
 * Which runtime a run ran on: an outside agent's when a step was its turn,
 * the workspace's when a model of its own answered, and otherwise the
 * agent's runtime as it is set now.
 */
export function runRuntime(
  steps: ReadonlyArray<{ model: string | null }>,
  agentRuntime: string | null,
  route?: { model?: string | null } | null,
): string | null {
  const outside = steps.find((s) => outsideAgentId(s.model) !== null)?.model ?? (outsideAgentId(route?.model) ? route!.model! : null);
  if (outside) return outside;
  if (steps.some((s) => s.model) || route?.model) return null;
  return agentRuntime;
}
