/**
 * Bots that learn, step 3 (#90): a skill's history, and the replay test.
 *
 * - `skill.versions`, `skill.diff`, `skill.restore`: skillService.ts. Every
 *   write of a skill's words appends a version in the store, so these only
 *   read and restore.
 * - `replay.run`, `replay.get`, `replay.list`, `replay.budget`: replay.ts.
 *   `replay.run` waits for the whole test (a few Dry Runs and a judge call)
 *   and returns the report.
 */

import {
  ErrorCodes,
  ProtocolError,
  type MethodName,
  type MethodParams,
  type MethodResults,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { RpcDeps } from './rpc.js';
import { ReplayService } from './replay.js';
import { diffVersions, listVersions, restoreVersion } from './skillService.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

type Methods =
  | 'skill.versions'
  | 'skill.diff'
  | 'skill.restore'
  | 'replay.run'
  | 'replay.get'
  | 'replay.list'
  | 'replay.budget';

/*
 * One service per workspace store, made on first use. Keyed on the store so a
 * workspace switch gets its own, and so "one test per bot at a time" holds
 * across every socket that asks.
 */
const services = new WeakMap<Store, ReplayService>();
function replayFor(deps: RpcDeps): ReplayService {
  let s = services.get(deps.store);
  if (!s) {
    s = new ReplayService({ store: deps.store, orchestrator: deps.orchestrator, runtime: deps.runtime });
    services.set(deps.store, s);
  }
  return s;
}

function botOrRefuse(deps: RpcDeps, botId: string) {
  const bot = deps.store.bots.get(botId);
  if (!bot) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That bot is not here.');
  return bot;
}

export const replayHandlers: { [M in Methods]: Handler<M> } = {
  'skill.versions': (p, deps) => ({ versions: listVersions(deps, p.skillId) }),

  'skill.diff': (p, deps) => ({ diff: diffVersions(deps, p.skillId, p.a, p.b) }),

  'skill.restore': (p, deps) => {
    const version = restoreVersion(deps, { skillId: p.skillId, n: p.n, createdBy: deps.caller?.name ?? null });
    return { skill: deps.store.skills.require(p.skillId), version };
  },

  'replay.run': (p, deps) => replayFor(deps).run({ botId: p.botId, change: p.change, ...(p.maxCases ? { maxCases: p.maxCases } : {}) }),

  'replay.get': (p, deps) => {
    const r = deps.store.replayReports.get(p.reportId);
    if (!r) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That test result is not here.');
    return r;
  },

  'replay.list': (p, deps) => {
    botOrRefuse(deps, p.botId);
    return { reports: deps.store.replayReports.listByBot(p.botId) };
  },

  'replay.budget': (p, deps) => replayFor(deps).budget(botOrRefuse(deps, p.botId)),
};
