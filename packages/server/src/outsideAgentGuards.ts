import { isOutsideAgentModel, type Bot, type PermissionAsk } from '@harness/core';
import { movesMoney } from './connectors/catalog.js';
import type { Store } from '@harness/store';

/**
 * Why an outside agent may not run for this agent here, or null.
 *
 * A repository with a network allowlist (`networkAllow`, netjail.ts) promises
 * that commands in it reach only the hosts on that list. Our own `shell` keeps
 * that promise; an outside agent runs commands with its own tools, outside the
 * jail, so it cannot. Refused with the reason rather than run unjailed.
 */
export function outsideAgentRefusal(bot: Bot, store: Store): string | null {
  if (!isOutsideAgentModel(bot.modelPolicy.primary)) return null;
  const repo = bot.repoId ? store.repos.get(bot.repoId) : undefined;
  if (repo && repo.networkAllow !== null && repo.networkAllow !== undefined) {
    return (
      `${bot.name} is set to an outside agent, and ${repo.name} limits which sites commands may reach. ` +
      'An outside agent runs commands with its own tools, where that limit cannot be applied, so it does not run in this repository. ' +
      'Pick a Lobstack model for this agent, or remove the network limit from the repository.'
    );
  }
  return null;
}

/**
 * Whether a call may move money, for the approval gate.
 *
 * Our own connectors are judged by their catalogue id (`movesMoney`), which we
 * control. An outside agent names its own MCP servers -- `Stripe`,
 * `stripe-live`, anything -- so a name proves nothing either way: every MCP
 * call an outside agent makes is treated as one that might (safety review,
 * round 2). That makes it asked every time, even on "Never ask", refused with
 * nobody watching, and never earnable.
 */
export function mayMoveMoney(ask: Pick<PermissionAsk, 'server' | 'kind' | 'origin'>): boolean {
  if (ask.kind === 'payment') return true;
  if (ask.origin === 'outside_agent' && ask.kind === 'mcp') return true;
  return movesMoney(ask.server);
}
