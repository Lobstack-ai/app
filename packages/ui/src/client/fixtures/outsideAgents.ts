/**
 * Fixture answers for outside agents (docs/outside-agents.md): a few in the
 * model picker, as the ACP engine lists them, and the yeses Settings ›
 * Permissions › Outside agents shows. `?consents=none` shows its empty state.
 */
import type { ModelDescriptor, OutsideAccessView, OutsideAgentConsent } from '@harness/core';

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

/** Claude Code not installed yet (one card installs it), Codex here, Hermes with no single vendor. */
export const OUTSIDE_AGENT_MODELS: ModelDescriptor[] = [
  outside('claude-code', 'Claude Code', { ownAccountVendor: 'Anthropic', installsOnFirstUse: true }),
  outside('codex', 'Codex', { ownAccountVendor: 'OpenAI' }),
  outside('hermes', 'Hermes Agent'),
];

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
