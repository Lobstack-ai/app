/**
 * Fixture answers for outside agents (docs/outside-agents.md): a few in the
 * model picker, as the ACP engine lists them, and the yeses Settings ›
 * Permissions › Outside agents shows. `?consents=none` shows its empty state.
 */
import type { ModelDescriptor, OutsideAccessView, OutsideAgentConsent, RuntimeSetupOutcome } from '@harness/core';

const outside = (id: string, name: string, extra: Partial<ModelDescriptor> = {}): ModelDescriptor => ({
  id: `acp:${id}`,
  name: `${name} (your login)`,
  tier: 'balanced',
  inputUsdPerMTok: 0,
  outputUsdPerMTok: 0,
  cachedInputUsdPerMTok: 0,
  outsideAgent: true,
  ...extra,
});

/**
 * Every state Settings › AI & Usage › Runtime shows: Claude Code installed
 * and ready, Codex asking to be signed in, Gemini that Lobstack installs on
 * first use, Hermes not here (with where to get it), Cursor that couldn't
 * start, and OpenCode ready with no single vendor.
 */
export const OUTSIDE_AGENT_MODELS: ModelDescriptor[] = [
  outside('claude-code', 'Claude Code', { ownAccountVendor: 'Anthropic' }),
  outside('codex', 'Codex', { ownAccountVendor: 'OpenAI', agentProblem: { kind: 'sign_in', reason: 'Needs you to sign in.' } }),
  outside('gemini', 'Gemini', { ownAccountVendor: 'Google', installsOnFirstUse: true, notInstalled: true, installSizeMb: 100 }),
  outside('copilot', 'GitHub Copilot', { ownAccountVendor: 'GitHub', installsOnFirstUse: true, notInstalled: true, installSizeMb: 210 }),
  outside('hermes', 'Hermes Agent', { notInstalled: true, installUrl: 'https://hermes-agent.nousresearch.com' }),
  outside('opencode', 'OpenCode'),
  outside('cursor', 'Cursor', { ownAccountVendor: 'Cursor', agentProblem: { kind: 'error', reason: 'cursor-agent exited before it answered (code 1).' } }),
];

/**
 * `runtimes.setup` as the daemon answers it: an install makes the agent
 * installed, a sign-in clears what it last said, and a look again for one
 * Lobstack can't install still finds nothing.
 */
export function fixtureRuntimeSetup(runtime: string, action: 'check' | 'install' | 'sign_in'): RuntimeSetupOutcome {
  const i = OUTSIDE_AGENT_MODELS.findIndex((m) => m.id === runtime);
  const m = OUTSIDE_AGENT_MODELS[i];
  if (!m) return { ok: false, state: 'not_installed', message: 'Lobstack can’t find that agent program on this computer.' };
  const name = m.name.replace(/ \(your login\)$/, '');
  if (m.notInstalled && action !== 'install') {
    return { ok: false, state: 'not_installed', message: m.installSizeMb ? `${name} isn’t installed yet. Lobstack can install it (about ${m.installSizeMb} MB).` : `${name} still isn’t on this computer. Install it from its own site, then press Check again.` };
  }
  if (action === 'install') {
    if (!m.installSizeMb) return { ok: false, state: 'not_installed', message: `${name} still isn’t on this computer. Install it from its own site, then press Check again.` };
    const { notInstalled: _n, installsOnFirstUse: _f, installSizeMb: _s, ...rest } = m;
    OUTSIDE_AGENT_MODELS[i] = rest;
    return { ok: true, state: 'ready', message: `${name} is installed. Sign in next, or just use it: it asks you to sign in the first time.` };
  }
  if (action === 'sign_in') {
    const { agentProblem: _p, ...rest } = m;
    OUTSIDE_AGENT_MODELS[i] = rest;
    return { ok: true, state: 'ready', message: `Signed in to ${name}.` };
  }
  return { ok: true, state: 'ready', message: `${name} is on this computer.` };
}

const DAY = 86_400_000;
const at = (agoMs: number) => new Date(Date.now() - agoMs).toISOString();

export const fixtureOutsideConsents: OutsideAgentConsent[] =
  new URLSearchParams(globalThis.location?.search ?? '').get('consents') === 'none'
    ? []
    : [
        { id: 'oac_fx_settings', kind: 'settings', agentName: 'Claude Code', place: 'api-gateway', at: at(6 * DAY) },
        { id: 'oac_fx_network', kind: 'network', agentName: 'Claude Code', place: 'api-gateway', at: at(4 * DAY) },
        { id: 'oac_fx_codex', kind: 'settings', agentName: 'Codex', place: 'Repo Watcher’s folder', at: at(DAY) },
      ];

/**
 * "Use from another app" (OutsideAccess.tsx): the first agent starts with a
 * key Claude Code used an hour ago; the rest start off. `?outside=off` starts
 * them all off.
 */
export const fixtureOutsideKeys = new Map<string, { hint: string; createdAt: string }>();
const outsideUsed = new Map<string, { at: string; client: string }>();
let outsideSeeded = new URLSearchParams(globalThis.location?.search ?? '').get('outside') === 'off';

export function fixtureOutsideAccess(botId: string): OutsideAccessView {
  if (!outsideSeeded) {
    outsideSeeded = true;
    fixtureOutsideKeys.set(botId, { hint: 'q7Rk', createdAt: at(3 * DAY) });
    outsideUsed.set(botId, { at: at(3_600_000), client: 'Claude Code' });
  }
  const key = fixtureOutsideKeys.get(botId);
  const used = outsideUsed.get(botId);
  return {
    botId,
    on: Boolean(key),
    hint: key?.hint ?? null,
    createdAt: key?.createdAt ?? null,
    lastUsedAt: used?.at ?? null,
    lastClient: used?.client ?? null,
    available: true,
    command: '/Applications/Lobstack.app/Contents/Resources/daemon/runtime/bin/node',
    script: '/Users/you/Library/Application Support/Lobstack/outside-apps/lobstack-mcp.cjs',
  };
}
