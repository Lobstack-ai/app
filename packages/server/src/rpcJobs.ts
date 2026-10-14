/**
 * The protocol for delegated jobs. Thin: the rules are in core/src/jobs.ts,
 * the state in repos/jobs.ts and the moves in jobs.ts.
 */

import { ErrorCodes, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import { JobMoveError } from '@harness/store';
import type { JobService } from './jobs.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

type Methods = 'job.create' | 'job.list' | 'job.get' | 'job.decidePlan' | 'job.review' | 'job.cancel';

function service(deps: RpcDeps): JobService {
  if (!deps.jobs) throw new ProtocolError(ErrorCodes.CONFLICT, 'Delegation is not available in this workspace.');
  return deps.jobs;
}

/** A refused move is the person's to read. */
async function plain<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof JobMoveError || (err instanceof Error && /plan needs at least one step/.test(err.message))) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, err.message);
    }
    throw err;
  }
}

export const jobHandlers: { [M in Methods]: Handler<M> } = {
  'job.create': (p, deps) =>
    plain(() => {
      const bot = deps.store.bots.get(p.botId);
      if (!bot || bot.archived) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent is not available.');
      if (p.threadId && !deps.store.threads.get(p.threadId)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That conversation no longer exists.');
      return service(deps).delegate({ originThreadId: p.threadId ?? null, botId: p.botId, brief: String(p.brief ?? '') });
    }),
  'job.list': (p, deps) =>
    deps.store.jobs.list({ ...(p.originThreadId ? { originThreadId: p.originThreadId } : {}), ...(p.open ? { open: true } : {}) }),
  'job.get': (p, deps) => {
    const job = deps.store.jobs.get(p.jobId);
    if (!job) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That job no longer exists.');
    return job;
  },
  'job.decidePlan': (p, deps) => plain(() => service(deps).decidePlan(p.jobId, p.action, p.plan)),
  'job.review': (p, deps) => plain(() => service(deps).review(p.jobId, p.action, p.note)),
  'job.cancel': (p, deps) => plain(() => service(deps).cancel(p.jobId)),
};
