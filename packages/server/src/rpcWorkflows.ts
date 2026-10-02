/**
 * Automations and workflows in the canvas: run history, workflow runs, and a
 * job's plan saved as a workflow. See core/src/canvas.ts.
 */

import { ErrorCodes, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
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

const notYet = (): never => {
  throw new ProtocolError(ErrorCodes.CONFLICT, 'Not built yet.');
};

export const workflowHandlers: { [M in Methods]: Handler<M> } = {
  'routine.runs': notYet,
  'trigger.runs': notYet,
  'workflow.get': notYet,
  'workflow.list': notYet,
  'workflow.resume': notYet,
  'workflow.cancel': notYet,
  'workflow.fromJob': notYet,
};
