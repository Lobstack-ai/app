import {
  ACCOUNT_RUNTIME_NAME,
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
 * What Settings › AI & Usage › Runtime and an agent's Brain tab list, without
 * React (docs/design/run-any-agent.md). One row per runtime: a mark, a name,
 * at most one short plain line, and a status only when it matters.
 *
 * Copy rules (Brandon, 2026-12-09): no "CLI", "ACP", "engine" or "outside
 * agent" anywhere a person reads. Technical detail (what the account said,
 * paths, hosts) lives behind a row's Details.
 */

export type RuntimeStatus = 'signed_in' | 'ready' | 'needs_sign_in' | 'not_installed' | 'not_set_up' | 'error';

export const STATUS_WORDS: Record<RuntimeStatus, string> = {
  signed_in: 'Signed in',
  ready: 'Ready',
  needs_sign_in: 'Needs sign-in',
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
  /** The workspace's runtime: every agent without one of its own runs on it. */
  isDefault: boolean;
  /** An agent program Lobstack installs on first use, after a yes: about how big. */
  installSizeMb?: number;
  /** Where to get one Lobstack can't install. */
  installUrl?: string;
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
  lobstack: { line: 'Your Lobstack account — free credit to start', mark: { kind: 'lobstack' } },
  copilot: { line: 'Uses your GitHub Copilot plan', mark: { kind: 'brand', slug: 'githubcopilot' } },
  byok: { line: 'OpenAI, Anthropic, xAI, Gemini or any compatible host', mark: { kind: 'key' } },
};

/**
 * Another agent program's name and line, where its own name or the catalogue's
 * would be jargon. Not listed: its catalogue name and "Uses your own account".
 */
const AGENTS: Record<string, { name?: string; line: string; brand?: RuntimeMarkSlug }> = {
  'claude-code': { line: 'Uses your Claude subscription', brand: 'claude' },
  codex: { line: 'Uses your ChatGPT plan', brand: 'openai' },
  gemini: { name: 'Gemini', line: 'Uses your Google account', brand: 'googlegemini' },
  // The same name as the account runtime: it is the same Copilot, and Settings shows it as one row (`withCopilotMerged`).
  copilot: { name: 'GitHub Copilot', line: 'Uses your GitHub Copilot plan', brand: 'githubcopilot' },
  hermes: { name: 'Hermes', line: 'Uses the model you set up in Hermes', brand: 'hermes' },
  opencode: { line: 'Uses the provider you set up in OpenCode', brand: 'opencode' },
  'qwen-code': { line: 'Uses your Qwen account', brand: 'qwen' },
  cline: { line: 'Uses the provider you set up in Cline', brand: 'cline' },
  kimi: { line: 'Uses your Kimi account', brand: 'kimi' },
  'codebuddy-code': { line: 'Uses your CodeBuddy account', brand: 'codebuddy' },
  cursor: { line: 'Uses your Cursor plan', brand: 'cursor' },
  'mistral-vibe': { line: 'Uses your Mistral account', brand: 'mistralai' },
  junie: { line: 'Uses your JetBrains account', brand: 'jetbrains' },
};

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

/** The runtime's name for an agent, as the Brain tab and the readiness list say it. */
export function runtimeLabel(runtime: string | null, models: readonly ModelDescriptor[], engine: RuntimeEngine | string | null): string {
  if (!runtime) {
    const name = engine === 'lobstack' || engine === 'copilot' || engine === 'byok' ? ACCOUNT_RUNTIME_NAME[engine] : 'this workspace’s';
    return `Workspace default (${name})`;
  }
  const row = agentRows(models).find((r) => r.id === runtime);
  return row?.name ?? runtime.slice(4);
}
