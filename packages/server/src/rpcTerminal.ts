/**
 * The integrated terminal's protocol. See terminal.ts.
 *
 * OWNER ONLY. A terminal is a shell as the person who started the daemon, so
 * a caller who reached a shared workspace from another computer (`deps.caller`
 * is set for them and only them) is refused every method here, including
 * reading what an open terminal printed.
 */

import { ErrorCodes, ProtocolError, type Id, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import type { RpcDeps } from './rpc.js';
import type { TerminalHub } from './terminal.js';
import { ensureScratch } from './scratch.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];
type Methods = 'terminal.open' | 'terminal.input' | 'terminal.resize' | 'terminal.close' | 'terminal.list' | 'terminal.botHistory';

function hub(deps: RpcDeps): TerminalHub {
  if (deps.caller) {
    throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Only the person at this computer can open its terminal.');
  }
  if (!deps.terminal) throw new ProtocolError(ErrorCodes.CONFLICT, 'This daemon has no terminal.');
  return deps.terminal;
}

const MAX_INPUT = 64 * 1024;

/**
 * Where a bot works in a conversation: its worktree when it has a repository
 * that is ready, else its scratch directory. The same rule the orchestrator
 * uses, so the terminal opens exactly where the bot's own commands run.
 */
async function workingCopy(deps: RpcDeps, botId: Id, threadId: Id | undefined): Promise<{ cwd: string; title: string }> {
  const bot = deps.store.bots.get(botId);
  if (!bot) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That bot is not there.');
  if (!threadId) return { cwd: '', title: bot.name };
  const repo = bot.repoId ? deps.store.repos.get(bot.repoId) : undefined;
  if (repo && repo.state === 'ready') {
    try {
      const wt = await deps.repos.ensureWorktree(repo.id, threadId);
      return { cwd: wt.path, title: `${bot.name} · ${repo.name}` };
    } catch {
      /* fall through to scratch */
    }
  }
  return { cwd: ensureScratch(deps.config.workDir, bot.id, threadId), title: bot.name };
}

export const terminalHandlers: { [M in Methods]: Handler<M> } = {
  'terminal.open': async (p, deps) => {
    const h = hub(deps);
    if (p.threadId && !deps.store.threads.get(p.threadId)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That conversation is not there.');
    const where = p.botId ? await workingCopy(deps, p.botId, p.threadId) : { cwd: '', title: '' };
    try {
      return h.open({
        cwd: where.cwd || null,
        title: where.title,
        botId: p.botId ?? null,
        threadId: p.threadId ?? null,
        ...(p.cols !== undefined ? { cols: p.cols } : {}),
        ...(p.rows !== undefined ? { rows: p.rows } : {}),
      });
    } catch (err) {
      throw new ProtocolError(ErrorCodes.CONFLICT, err instanceof Error ? err.message : String(err));
    }
  },
  'terminal.input': (p, deps) => {
    if (typeof p.data !== 'string' || p.data.length > MAX_INPUT) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Input must be text, at most 64 KB at a time.');
    try {
      hub(deps).input(p.terminalId, p.data);
    } catch (err) {
      if (err instanceof ProtocolError) throw err;
      throw new ProtocolError(ErrorCodes.NOT_FOUND, err instanceof Error ? err.message : String(err));
    }
    return { ok: true };
  },
  'terminal.resize': (p, deps) => {
    try {
      hub(deps).resize(p.terminalId, p.cols, p.rows);
    } catch (err) {
      if (err instanceof ProtocolError) throw err;
      throw new ProtocolError(ErrorCodes.NOT_FOUND, err instanceof Error ? err.message : String(err));
    }
    return { ok: true };
  },
  'terminal.close': (p, deps) => {
    hub(deps).close(p.terminalId);
    return { ok: true };
  },
  'terminal.list': (_p, deps) => {
    if (deps.caller) throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Only the person at this computer can open its terminal.');
    const t = deps.terminal;
    return { available: Boolean(t?.available()), terminals: t ? t.list() : [] };
  },
  'terminal.botHistory': (_p, deps) => hub(deps).botHistory(),
};
