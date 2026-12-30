/** Show It Once (shown.ts). Owner only: it works in the person's own mail and folders. */
import { ErrorCodes, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import type { RpcDeps } from './rpc.js';
import type { ShownJobs } from './shown.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]>;
type Methods = Extract<MethodName, `shown.${string}`>;

function shown(deps: RpcDeps): ShownJobs {
  if (deps.caller !== undefined && deps.caller.kind !== 'owner') throw new ProtocolError(ErrorCodes.FORBIDDEN, "This workspace runs on someone else's computer. Its owner's jobs work only there.");
  if (!deps.shown) throw new ProtocolError(ErrorCodes.CONFLICT, 'Show It Once isn’t available here.');
  return deps.shown;
}
export const shownHandlers: { [M in Methods]: Handler<M> } = {
  'shown.list': async (_p, deps) => ({ jobs: shown(deps).list() }),
  'shown.counts': async (p, deps) => ({ counts: await shown(deps).counts(p.job) }),
  'shown.try': async (p, deps) => ({ lines: await shown(deps).try(p.job) }),
  'shown.now': async (p, deps) => shown(deps).now(p.job, p.refs),
  'shown.save': async (p, deps) => shown(deps).keep(p.job, p.id),
  'shown.set': async (p, deps) => shown(deps).set(p.id, { on: p.on, ask: p.ask }),
  'shown.remove': async (p, deps) => (shown(deps).remove(p.id), { ok: true }),
  'shown.back': async (p, deps) => shown(deps).back(p.doneId),
};
