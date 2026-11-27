/**
 * Fixture answers for outside agents (docs/outside-agents.md): a few in the
 * model picker, as the ACP engine lists them, and the yeses Settings ›
 * Permissions › Outside agents shows. `?consents=none` shows its empty state.
 */
import type { ModelDescriptor, OutsideAgentConsent } from '@harness/core';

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
