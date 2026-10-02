/**
 * Automations and workflows in the canvas: run history, workflow runs, and a
 * job's plan saved as a workflow. See core/src/canvas.ts; the runner is
 * workflows.ts, the history queries store/src/repos/automationRuns.ts.
 */

import { ErrorCodes, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import { workflowFromJob } from './jobs.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];
type Methods =
  | 'routine.runs'
  | 'trigger.runs'
  | 'workflow.get'
  | 'workflow.list'
  | 'workflow.resume'
  | 'workflow.cancel'
  | 'workflow.fromJob';

/** A history page: 50 unless asked, never more than 200. */
function limitOf(raw: unknown, fallback = 50): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : fallback;
  return Math.min(Math.max(n, 1), 200);
}

function requireRoutine(deps: RpcDeps, routineId: string): void {
  if (!deps.store.routines.get(routineId)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That routine no longer exists.');
}

export const workflowHandlers: { [M in Methods]: Handler<M> } = {
  'routine.runs': (p, deps) => {
    requireRoutine(deps, p.routineId);
    return deps.store.automationRuns.forRoutine(p.routineId, limitOf(p.limit));
  },
  'trigger.runs': (p, deps) => {
    if (!deps.store.triggers.get(p.triggerId)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That trigger no longer exists.');
    return deps.store.automationRuns.forTrigger(p.triggerId, limitOf(p.limit));
  },
  'workflow.get': (p, deps) => deps.scheduler.workflows.get(p.workflowRunId),
  'workflow.list': (p, deps) => {
    requireRoutine(deps, p.routineId);
    return deps.scheduler.workflows.list(p.routineId, limitOf(p.limit, 20));
  },
  'workflow.resume': (p, deps) =>
    deps.scheduler.workflows.resume(p.workflowRunId, String(p.fromStepId ?? ''), deps.caller?.name ?? null),
  'workflow.cancel': (p, deps) => deps.scheduler.workflows.cancel(p.workflowRunId),
  'workflow.fromJob': (p, deps) => workflowFromJob(deps, p.jobId, p.name),
};
