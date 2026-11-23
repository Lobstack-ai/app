import { isOutsideAgentModel, type Bot, type PermissionAsk } from '@harness/core';
import { movesMoney } from './connectors/catalog.js';
import type { Store } from '@harness/store';

/**
 * The project an outside agent works in, for what it remembers per project
 * (runtime acpConsent.ts): the repository when the agent has one ready, else
 * the agent's own folder.
 *
 * A repository with a network allowlist (`networkAllow`, netjail.ts) promises
 * that commands in it reach only the hosts on that list. Our own `shell` keeps
 * that promise; an outside agent runs commands with its own tools, outside the
 * jail. So `networkLimited` is set, and the engine asks ONCE per project and
 * agent whether to run it there anyway (Brandon, 2026-11-22: "Let the agents
 * run"), and remembers the yes.
 */
export function outsideAgentProject(bot: Bot, store: Store): { key: string; name: string; networkLimited: boolean } | undefined {
  if (!isOutsideAgentModel(bot.modelPolicy.primary)) return undefined;
  const repo = bot.repoId ? store.repos.get(bot.repoId) : undefined;
  if (repo) return { key: `repo:${repo.id}`, name: repo.name, networkLimited: repo.networkAllow !== null && repo.networkAllow !== undefined };
  return { key: `bot:${bot.id}`, name: `${bot.name}’s folder`, networkLimited: false };
}

/** One command line for the person's own shell in the terminal panel (PowerShell on Windows, a POSIX shell elsewhere). */
export function terminalLine(command: string, args: readonly string[], platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') {
    const q = (a: string): string => `'${a.replace(/'/g, "''")}'`;
    return `& ${[command, ...args].map(q).join(' ')}`;
  }
  const q = (a: string): string => (/^[A-Za-z0-9_\/.:=@+-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);
  return [command, ...args].map(q).join(' ');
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
