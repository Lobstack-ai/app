/**
 * An agent's own page, when it is a program: who is on its team, and what it
 * may read of what the person said no to (runtime astac/declined.ts).
 *
 * No agent has a tool that reaches this: letting one read a person's noes is
 * for the person, in the owner's window.
 */

import { astacProgram, botRuntime, DECLINED_DAYS, ErrorCodes, ProtocolError, type AstacAbout, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import { astac } from '@harness/runtime';
import type { RpcDeps } from './rpc.js';

type Methods = 'astac.about' | 'astac.declined';
type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => MethodResults[M];

function here(deps: RpcDeps, botId: string): { dir: string; name: string; agent: astac.AgentPowers | null; model: string; others: Array<{ name: string; label: string }> } {
  if (deps.caller !== undefined && deps.caller.kind !== 'owner') throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Only the person who owns this computer can see and set this.');
  const bot = deps.store.bots.get(botId);
  const name = bot ? astacProgram(botRuntime(bot)) : null;
  if (!bot || !name) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent isn’t a program.');
  const dir = deps.orchestrator.astacPrograms();
  const source = astac.programOf(astac.loadState(dir), name);
  const r = source === null ? null : astac.install({ source, files: [], by: '', why: '', day: '2026-01-01', kept: true });
  const others = deps.store.bots
    .list()
    .filter((b) => !b.archived && b.id !== botId)
    .flatMap((b) => {
      const n = astacProgram(botRuntime(b));
      return n ? [{ name: n, label: b.name }] : [];
    });
  return { dir, name, agent: r?.ok ? r.agent : null, model: bot.modelPolicy.light, others };
}

function about({ dir, name, agent, model, others }: ReturnType<typeof here>): AstacAbout {
  const { choice, read } = astac.declinedKept(dir, name);
  return { members: agent?.members ?? [], declined: agent?.declined ? { ...choice, model, agents: others, read } : null };
}

export const astacAboutHandlers: { [M in Methods]: Handler<M> } = {
  'astac.about': (p, deps) => about(here(deps, p.botId)),
  'astac.declined': (p, deps) => {
    const h = here(deps, p.botId);
    if (!h.agent?.declined) throw new ProtocolError(ErrorCodes.CONFLICT, `${h.name} doesn’t read what you said no to.`);
    const was = astac.declinedKept(h.dir, h.name).choice;
    if (p.days !== undefined && !(DECLINED_DAYS as readonly unknown[]).includes(p.days)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That isn’t one of the choices.');
    const known = new Set(h.others.map((o) => o.name));
    const from = p.from === undefined ? was.from : [...new Set(p.from.map(String))].filter((n) => known.has(n));
    astac.chooseDeclined(h.dir, h.name, { on: p.on === undefined ? was.on : p.on === true, from, days: p.days === undefined ? was.days : p.days });
    return about(h);
  },
};
