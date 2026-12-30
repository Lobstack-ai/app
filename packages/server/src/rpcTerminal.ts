/**
 * The integrated terminal's protocol. See terminal.ts.
 *
 * OWNER ONLY. A terminal is a shell as the person who started the daemon, so
 * a person who reached a shared workspace from another computer is refused
 * every method here, including reading what an open terminal printed.
 *
 * Every connection carries a caller, the owner's own included (wsServer.ts
 * stamps `caller ?? owner` on each one). So "from elsewhere" is a caller whose
 * kind is not `owner`, never merely "a caller is set": that test refused the
 * owner too, which is how 0.11.3 shipped a terminal nobody could open.
 */

import { ErrorCodes, ProtocolError, type Id, type MethodName, type MethodParams, type MethodResults, type Repo } from '@harness/core';
import { existsSync } from 'node:fs';
import type { RpcDeps } from './rpc.js';
import type { TerminalHub } from './terminal.js';
import { ensureScratch } from './scratch.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];
type Methods = 'terminal.open' | 'terminal.input' | 'terminal.resize' | 'terminal.close' | 'terminal.list' | 'terminal.botHistory';

const ELSEWHERE = "This workspace runs on someone else's computer. Its terminal opens only there.";

/** A person who reached this workspace from another computer. The owner is not one. */
function fromElsewhere(deps: RpcDeps): boolean {
  return deps.caller !== undefined && deps.caller.kind !== 'owner';
}

function hub(deps: RpcDeps): TerminalHub {
  if (fromElsewhere(deps)) throw new ProtocolError(ErrorCodes.FORBIDDEN, ELSEWHERE);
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
  if (!bot) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent is not there.');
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

/** A project's own folder, or an agent's copy of it from one conversation (Lobstack Code). */
function projectFolder(deps: RpcDeps, repo: Repo, threadId: Id | undefined): { cwd: string; title: string } {
  const cwd = threadId ? deps.repos.worktreePath(repo.id, threadId) : deps.repos.gitDirFor(repo.id);
  return { cwd: existsSync(cwd) ? cwd : '', title: repo.name };
}

export const terminalHandlers: { [M in Methods]: Handler<M> } = {
  'terminal.open': async (p, deps) => {
    const h = hub(deps);
    if (p.threadId && !deps.store.threads.get(p.threadId)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That conversation is not there.');
    const repo = p.repoId === undefined ? undefined : deps.store.repos.get(p.repoId);
    if (p.repoId !== undefined && !repo) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That project is not there.');
    const where = repo ? projectFolder(deps, repo, p.threadId) : p.botId ? await workingCopy(deps, p.botId, p.threadId) : { cwd: '', title: '' };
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
    if (fromElsewhere(deps)) throw new ProtocolError(ErrorCodes.FORBIDDEN, ELSEWHERE);
    const t = deps.terminal;
    return { available: Boolean(t?.available()), terminals: t ? t.list() : [] };
  },
  'terminal.botHistory': (_p, deps) => hub(deps).botHistory(),
};
