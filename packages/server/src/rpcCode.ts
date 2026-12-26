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
  beforeIn, branchesIn, commitIn, discardIn, fetchIn, filesIn, listIn, logIn, makeIn, moveIn, openPlace, pullIn, pushIn, readIn,
  replaceIn, saveIn, searchIn, stageIn, staleIn, statusIn, stopMergeIn, switchIn, uncommitIn,
} from './codeService.js';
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
  'code.commit': mine(commitIn),
  'code.uncommit': mine(uncommitIn),
  'code.log': mine(logIn),
  'code.branches': mine(branchesIn),
  'code.switch': mine(switchIn),
  'code.fetch': mine(fetchIn),
  'code.pull': mine(pullIn),
  'code.stopMerge': mine(stopMergeIn),
  'code.push': mine(pushIn),
};
