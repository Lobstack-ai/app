import { createHash } from 'node:crypto';
import { botRuntime, type Bot, type MakeKind, type PermissionAsk, type StartSessionSpec } from '@harness/core';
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
export function outsideAgentProject(bot: Bot, store: Store): StartSessionSpec['project'] {
  if (!botRuntime(bot)) return undefined;
  const repo = bot.repoId ? store.repos.get(bot.repoId) : undefined;
  if (repo) {
    const allow = repo.networkAllow;
    if (allow === null || allow === undefined) return { key: `repo:${repo.id}`, name: repo.name, networkLimited: false };
    // Which list a yes was for: a changed list (tightened, say) asks again.
    const policy = createHash('sha256').update(JSON.stringify([...allow].map(String).sort())).digest('hex').slice(0, 16);
    return { key: `repo:${repo.id}`, name: repo.name, networkLimited: true, networkPolicy: policy };
  }
  return { key: `bot:${bot.id}`, name: `${bot.name}’s folder`, networkLimited: false };
}

/**
 * One command line for the person's own shell in the terminal panel
 * (PowerShell on Windows, a POSIX shell elsewhere). PowerShell ends a
 * single-quoted string at any of ' ‘ ’ ‚ ‛, not just the ASCII one, so each
 * is doubled (safety review, round 3).
 */
export function terminalLine(command: string, args: readonly string[], platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') {
    const q = (a: string): string => `'${a.replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&')}'`;
    return `& ${[command, ...args].map(q).join(' ')}`;
  }
  const q = (a: string): string => (/^[A-Za-z0-9_\/.:=@+-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);
  return [command, ...args].map(q).join(' ');
}

/**
 * Whether a call is our own make_image or make_video, or null for every other:
 * a connector's tool of that name is its own. Read from the start of the
 * target, so one that couldn't say which company still counts.
 */
export function makingOf(ask: Pick<PermissionAsk, 'server' | 'kind'> & { target?: string }): MakeKind | null {
  if (ask.kind !== 'custom_tool' || ask.server) return null;
  return (/^make_(image|video)(?![a-z_])/.exec(ask.target ?? '')?.[1] as MakeKind | undefined) ?? null;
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
 *
 * A video is the same (makeMedia/): it can cost dollars on the person's own
 * account, so each one is its own yes.
 */
export function mayMoveMoney(ask: Pick<PermissionAsk, 'server' | 'kind' | 'origin'> & { target?: string }): boolean {
  if (ask.kind === 'payment') return true;
  if (makingOf(ask) === 'video') return true;
  if (ask.origin === 'outside_agent' && ask.kind === 'mcp') return true;
  return movesMoney(ask.server);
}
