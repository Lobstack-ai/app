/**
 * Lobstack Code's editing, over the wire. See codeService.ts.
 *
 * OWNER ONLY, as Files and the terminal are: it writes in the person's own
 * folders and runs git as them. Somebody from another computer can still read
 * a repository (`repo.*`, code.ts), and change nothing.
 */

import { ErrorCodes, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import type { ChangesDeps } from './changes.js';
import {
  beforeIn, branchesIn, branchIn, clashesIn, commitIn, discardIn, fetchIn, filesIn, listIn, logIn, makeIn, moveIn, openPlace, pullIn, pushIn, readIn,
  replaceIn, saveIn, searchIn, stageIn, staleIn, statusIn, stopMergeIn, switchIn, trackIn, uncommitIn,
} from './codeService.js';
import { handOver, proposalsIn, sessionsIn, settleIn } from './codeAgent.js';
import { checkAstac, installAstac, projectPackages, testAstac, tryAstac } from './codeAstac.js';
import { cloneIn, githubIn, mergePrIn, newProject, openFolder, openPrIn, packagesIn, prIn, projectsIn, publishIn, type HubDeps } from './codeProjects.js';
import { runIn, sayRun, stepRun, stopRun, stopsRun, varsRun, waysOf, type RunDeps } from './codeRun.js';
import { installerFor } from './astacTools.js';
import { changesDeps, type RpcDeps } from './rpc.js';

type Methods = Extract<MethodName, `code.${string}`>;
type Handlers = { [M in Methods]: (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> };

const ELSEWHERE = "This workspace runs on someone else's computer. Its files can be changed only there.";

/** The owner, or a refusal, before anything is looked at. */
function mine<P, R>(work: (deps: ChangesDeps, p: P) => R | Promise<R>): (p: P, deps: RpcDeps) => Promise<R> {
  return async (p, deps) => {
    if (deps.caller !== undefined && deps.caller.kind !== 'owner') throw new ProtocolError(ErrorCodes.FORBIDDEN, ELSEWHERE);
    return work(changesDeps(deps), p);
  };
}

/** With the GitHub connection, for what goes to it. */
function hub(deps: RpcDeps): HubDeps {
  return {
    ...changesDeps(deps),
    ...(deps.webFetch ? { fetch: deps.webFetch } : {}),
    github: async () => {
      for (const c of deps.store.connectors.list()) {
        if (c.kind !== 'github' || !c.credentialRef) continue;
        const { token } = await deps.vault.get(c.credentialRef);
        const { owner } = JSON.parse(c.configJson || '{}') as { owner?: unknown };
        if (token) return { token, login: typeof owner === 'string' && owner ? owner : null };
      }
      return null;
    },
  };
}
/** With the terminal programs run in. */
const runner = (deps: RpcDeps): RunDeps => {
  if (!deps.terminal) throw new ProtocolError(ErrorCodes.CONFLICT, 'This daemon has no terminal.');
  return { changes: changesDeps(deps), terminal: deps.terminal, dir: deps.config.dataDir, tell: (s) => deps.bus.emit('code.debug', s) };
};
const runs =
  <P, R>(work: (deps: RunDeps, p: P) => Promise<R>): ((p: P, deps: RpcDeps) => Promise<R>) =>
  (p, deps) =>
    mine((_d, q: P) => work(runner(deps), q))(p, deps);
const away =
  <P, R>(work: (deps: HubDeps, p: P) => Promise<R>): ((p: P, deps: RpcDeps) => Promise<R>) =>
  (p, deps) =>
    mine((_d, q: P) => work(hub(deps), q))(p, deps);
/** The other windows hear about a project that came or changed. */
const told =
  <P, R>(work: (p: P, deps: RpcDeps) => Promise<R>, repoOf: (r: R, p: P) => string): ((p: P, deps: RpcDeps) => Promise<R>) =>
  async (p, deps) => {
    const r = await work(p, deps);
    const repo = deps.store.repos.get(repoOf(r, p));
    if (repo) deps.bus.emit('repo.updated', { repo });
    return r;
  };
/** The first commit is what agents need to branch from, so the project is looked at again after one. */
const settled = async (deps: ChangesDeps, repoId: string): Promise<void> => {
  if (deps.store.repos.get(repoId)?.state !== 'ready') await deps.repos.clone(repoId);
};

export const codeHandlers: Handlers = {
  'code.open': mine(openPlace),
  'code.list': mine(listIn),
  'code.files': mine(filesIn),
  'code.read': mine(readIn),
  'code.save': mine(saveIn),
  'code.stale': mine(staleIn),
  'code.make': mine(makeIn),
  'code.move': mine(moveIn),
  'code.search': mine(searchIn),
  'code.replace': mine(replaceIn),
  'code.status': mine(statusIn),
  'code.stage': mine(stageIn),
  'code.discard': mine(discardIn),
  'code.before': mine(beforeIn),
  'code.commit': mine(async (deps, p) => {
    const status = await commitIn(deps, p);
    await settled(deps, p.repoId);
    return status;
  }),
  'code.uncommit': mine(uncommitIn),
  'code.log': mine(logIn),
  'code.branches': mine(branchesIn),
  'code.switch': mine(switchIn),
  'code.fetch': mine(fetchIn),
  'code.pull': mine(pullIn),
  'code.stopMerge': mine(stopMergeIn),
  'code.push': mine(pushIn),
  'code.clashes': mine(clashesIn),
  'code.branch': mine(branchIn),
  'code.track': told(
    mine(async (deps, p) => {
      const status = await trackIn(deps, p);
      await settled(deps, p.repoId);
      return status;
    }),
    (_r, p) => p.repoId,
  ),

  'code.projects': mine(projectsIn),
  'code.openFolder': told(mine(openFolder), (r) => r.id),
  'code.newProject': told(mine(newProject), (r) => r.repo.id),
  'code.clone': told(away(cloneIn), (r) => r.id),
  'code.github': away(githubIn),
  'code.publish': away(publishIn),
  'code.pr': away(prIn),
  'code.openPr': away(openPrIn),
  'code.mergePr': away(mergePrIn),

  'code.sessions': mine(sessionsIn),
  'code.handOver': async (p, deps) => {
    const done = await mine(handOver)(p, deps);
    deps.orchestrator.handedOver(p.threadId, p.edits === true);
    return done;
  },
  'code.proposals': mine(proposalsIn),
  'code.settle': mine(settleIn),

  'code.astacCheck': mine(checkAstac),
  'code.astacTry': mine(tryAstac),
  'code.astacTest': mine(testAstac),
  'code.astacInstall': (p, deps) => mine(async (d, q: typeof p) => installAstac(q, installerFor({ store: deps.store, bus: deps.bus, dir: deps.orchestrator.astacPrograms(), connectors: deps.connectors, packages: await projectPackages(d, q) })))(p, deps),
  'code.ways': mine(waysOf),
  'code.run': runs(runIn),
  'code.stop': runs(stopRun),
  'code.step': mine((_deps, p) => stepRun(p)),
  'code.stops': mine((_deps, p) => stopsRun(p)),
  'code.vars': mine((_deps, p) => varsRun(p)),
  'code.say': mine((_deps, p) => sayRun(p)),
  'code.packages': away(packagesIn),
};
